import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/session_text.dart';
import '../../../theme/app_system_ui.dart';
import '../../../widgets/app_floating_surface.dart';
import '../../../widgets/chat_message_region.dart';
import '../../../widgets/session_detail/session_connection_error_view.dart';
import '../../../widgets/taskbots/taskbot_chat_cards.dart';

Widget buildTaskBotViewport(
  BuildContext context, {
  required bool noContent,
  required bool isEmptyFeed,
  required int epoch,
  required ValueNotifier<double> dockHeight,
  required int totalFeedCount,
  required IndexedWidgetBuilder buildFeedItem,
  required int historyCount,
  required List<Widget> tailCards,
  required int appendedCount,
  required int pageSize,
  required ScrollController scrollController,
  required String? error,
  required VoidCallback retry,
}) {
  final topBarInset = MediaQuery.paddingOf(context).top + 104;
  late final feed = ValueListenableBuilder<double>(
    valueListenable: dockHeight,
    builder: (context, dockHeight, _) {
      // 底部安全区与底栏在同帧内直接相加，避免 postFrameCallback 晚一帧回跳。
      final bottomPad = dockHeight + AppSystemUi.bottomSafeInset(context) + 12;
      if (isEmptyFeed) {
        return ListView.separated(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(16, topBarInset, 16, bottomPad),
          itemCount: totalFeedCount,
          separatorBuilder: (_, _) => const SizedBox(height: 16),
          itemBuilder: (ctx, index) => buildFeedItem(ctx, index),
        );
      }
      // 反向列表前插历史不会移动正文。实时区单独补偿高度变化，
      // 上翻期间保持历史列表索引稳定，避免不同高度的消息复用旧位置。
      return CustomScrollView(
        key: ValueKey(epoch),
        controller: scrollController,
        reverse: true,
        physics: const AlwaysScrollableScrollPhysics(),
        slivers: [
          TaskBotFeedTail(
            child: SliverMainAxisGroup(
              slivers: [
                SliverToBoxAdapter(
                  child: Padding(
                    padding: EdgeInsets.fromLTRB(16, 0, 16, bottomPad),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (final card in tailCards)
                          Padding(
                            padding: const EdgeInsets.only(top: 16),
                            child: card,
                          ),
                      ],
                    ),
                  ),
                ),
                ...taskBotAppendedSlivers(
                  count: appendedCount,
                  pageSize: pageSize,
                  itemBuilder: (ctx, i) => buildFeedItem(ctx, historyCount + i),
                ),
              ],
            ),
          ),
          SliverPadding(
            padding: EdgeInsets.fromLTRB(16, topBarInset, 16, 0),
            sliver: SliverList.separated(
              itemCount: historyCount,
              separatorBuilder: (_, _) => const SizedBox(height: 16),
              itemBuilder: (ctx, index) =>
                  buildFeedItem(ctx, historyCount - 1 - index),
            ),
          ),
        ],
      );
    },
  );
  return ChatMessageRegion(
    key: ValueKey(epoch),
    topPadding: topBarInset,
    dockHeight: dockHeight,
    error: noContent && error != null
        ? SessionConnectionErrorView(message: error, onRetry: retry)
        : null,
    child: noContent ? null : feed,
  );
}

Widget taskBotJumpButton({
  required ValueNotifier<({bool autoFollow, int unread, bool showJump})>
  anchorNotifier,
  required ValueNotifier<double> dockHeight,
  required VoidCallback jump,
}) => LayoutBuilder(
  builder: (context, bodyConstraints) {
    final keyboardOpen =
        AppKeyboardVisibilityScope.isVisibleOf(context) ||
        bodyConstraints.maxHeight < 460;
    return ListenableBuilder(
      listenable: Listenable.merge([anchorNotifier, dockHeight]),
      builder: (context, _) {
        final anchor = anchorNotifier.value;
        final totalDockHeight =
            dockHeight.value + AppSystemUi.bottomSafeInset(context);
        final remainingHeight = bodyConstraints.maxHeight - totalDockHeight;
        final showJumpBtn =
            (anchor.showJump || anchor.unread > 0) &&
            !(keyboardOpen && remainingHeight < 220);
        if (!showJumpBtn) {
          return const SizedBox.shrink();
        }
        return AppFloatingJumpBottomButton(
          buttonKey: const ValueKey('taskbot-jump-bottom-btn'),
          hasUnread: anchor.unread > 0,
          label: anchor.unread > 0
              ? SessionText.unreadNewMessages(anchor.unread)
              : context.tr('回到底部'),
          onPressed: jump,
        );
      },
    );
  },
);
