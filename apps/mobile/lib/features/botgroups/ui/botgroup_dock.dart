import 'dart:async';
import '../../../widgets/session_detail/session_add_sheet.dart';
import '../../../models/input_request.dart';
import '../../../widgets/session_detail/input_request_card.dart';
import 'package:flutter/material.dart';
import '../../../models/botgroup.dart';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/bot_memory_text.dart';
import '../../../l10n/domains/session_text.dart';
import '../../../widgets/app_toast.dart';
import '../../../theme/app_system_ui.dart';
import '../../../widgets/app_floating_surface.dart';
import '../../../widgets/botgroups/botgroup_ask_user_card.dart';
import '../../../widgets/botgroups/botgroup_composer_bar.dart';
import '../../../widgets/botgroups/botgroup_mention_draft.dart';
import '../../../widgets/botgroups/botgroup_pending_actions.dart';
import '../../../widgets/botgroups/botgroup_live_panel.dart';
import '../../../widgets/plan/live_botgroup_plan_bar.dart';
import '../state/botgroup_conversation.dart';
import '../state/botgroup_outbound_controller.dart';
import '../state/botgroup_callback_trace_controller.dart';
import '../state/botgroup_ask_action_controller.dart';
import '../state/botgroup_ask_user_state.dart';

Widget buildBotGroupDock(
  BuildContext context, {
  required BotGroupConversation chat,
  required BotGroupOutboundController outbound,
  required BotGroupAskActionController ask,
  required BotGroupCallbackTraceController trace,
  required List<BotGroupLiveActivityModel> activities,
  required List<BotGroupPendingAction> actions,
  required BotGroupMentionDraft composerController,
  required FocusNode composerFocusNode,
  required ValueNotifier<bool> mentionPopupVisibleNotifier,
  required ValueNotifier<double> dockHeightNotifier,
  required ValueNotifier<({bool autoFollow, int unread, bool showJump})>
  scrollAnchorNotifier,
  required BoxConstraints viewportConstraints,
  required ValueChanged<double> handleDockHeightChanged,
  required Future<void> Function({
    String? initialBotId,
    String? initialApprovalId,
  })
  openLiveSheet,
  required Future<void> Function(List<BotGroupPendingAction>) openCapsule,
  required Future<void> Function() syncIncremental,
  required Future<void> Function(int) jumpToMessageSeq,
  required VoidCallback scrollToBottom,
  required VoidCallback tick,
  required void Function(String draft, {PendingAskReplyTarget? askTarget})
  prefillDraftAndFocus,
  required ValueChanged<InputRequestModel> openInputRequest,
  required ValueChanged<int> focusAsk,
}) {
  final inputs = actions.where((a) => a.isInput).toList(growable: false);
  Widget? buildRuntimeInputCards() {
    if (inputs.isEmpty) return null;
    return InputRequestScope(
      controller: ask.inputRequestController,
      onOpen: openInputRequest,
      child: ListView.separated(
        primary: false,
        shrinkWrap: true,
        padding: EdgeInsets.zero,
        itemCount: inputs.length,
        separatorBuilder: (_, _) => const SizedBox(height: 8),
        itemBuilder: (_, i) => InputRequestCard(
          request: inputs[i].input!,
          actorName: inputs[i].activity.botName,
          margin: EdgeInsets.zero,
        ),
      ),
    );
  }

  final keyboardOpen = AppKeyboardVisibilityScope.isVisibleOf(context);
  final pendingAsks = chat.resolvePendingAsks();
  final focusedAskSeq = resolveNextFocusedPendingAskSeq(
    items: pendingAsks,
    currentFocusedSeq: chat.focusedPendingAskSeq,
  );
  Widget? buildBottomStatusCapsule(
    BuildContext context,
    List<BotGroupPendingAction> actions,
  ) {
    if (activities.isNotEmpty) {
      // 计划浮条只列有计划的成员，多人时必须保留全员实时入口。
      if (actions.isEmpty &&
          activities.length == 1 &&
          activities.single.plan?.isEmpty == false) {
        return ValueListenableBuilder<bool>(
          valueListenable: mentionPopupVisibleNotifier,
          builder: (ctx, mentionOpen, _) => LiveBotGroupPlanBar(
            activities: activities,
            members: chat.group.members,
            keyboardOpen: AppKeyboardVisibilityScope.isVisibleOf(ctx),
            mentionPopupVisible: mentionOpen,
            onOpenLiveSheet: (botId) =>
                unawaited(openLiveSheet(initialBotId: botId)),
          ),
        );
      }
      return BotGroupLiveCapsuleBar(
        activities: activities,
        members: chat.group.members,
        tracesBySession: trace.liveTracesBySession,
        embedded: true,
        pendingActions: actions,
        onTap: () => unawaited(openCapsule(actions)),
      );
    }

    final handoff = outbound.dispatchHandoff;
    if (handoff != null) {
      final names = handoff.targetNames;
      final summary = BotMemoryText.botGroupMembersSummary(names);
      if (handoff.allDeferred) {
        return BotGroupDispatchStatusCapsule(
          label: BotMemoryText.botGroupDeferredStatus(summary),
          spinning: false,
          embedded: true,
        );
      }
      if (handoff.timedOut) {
        return BotGroupDispatchStatusCapsule(
          label: context.tr('已送达，暂未收到实时状态 · 点此刷新'),
          spinning: false,
          timedOut: true,
          embedded: true,
          onTapRefresh: () {
            unawaited(syncIncremental());
          },
        );
      }
      return BotGroupDispatchStatusCapsule(
        label: BotMemoryText.botGroupWakingStatus(summary),
        spinning: true,
        embedded: true,
      );
    }

    return null;
  }

  final composerWidget = BotGroupComposerBar(
    controller: composerController,
    focusNode: composerFocusNode,
    members: chat.group.members,
    liveActivities: activities,
    statusCapsule: buildBottomStatusCapsule(context, actions),
    onDockHeightChanged: handleDockHeightChanged,
    onMentionPopupVisibilityChanged: (visible) {
      if (mentionPopupVisibleNotifier.value != visible) {
        mentionPopupVisibleNotifier.value = visible;
      }
    },
    onOpenLiveSheet: () => unawaited(openLiveSheet()),
    preferQueue: outbound.preferQueue,
    onTogglePreferQueue: () => outbound.setPreferQueue(!outbound.preferQueue),
    pendingAskReply: outbound.pendingAskReply,
    onClearPendingAskReply: outbound.clearPendingAskReply,
    onUnavailableMentionTap: (member) {
      final reason = member.unavailableReason?.trim();
      AppToast.show(
        context,
        reason != null && reason.isNotEmpty
            ? context.tr(reason)
            : '${member.displayName} ${context.tr('当前不可用')}',
      );
    },
    hintText: context.tr('输入消息，输入 @ 提及群成员…'),
    submitting: outbound.sending,
    pendingAttachments: outbound.pendingAttachments,
    pickingAttachment: outbound.pickingAttachment,
    onPickAttachmentsWithContext: (anchor) async {
      final action = await showAttachmentMenu(
        anchor,
        remaining: 5 - outbound.pendingAttachments.length,
      );
      if (anchor.mounted && action != null) {
        await outbound.pickAttachments(action);
      }
    },
    onRemoveAttachment: outbound.removeAttachment,
    onSubmit: outbound.sendMessage,
  );
  if (chat.messages.isEmpty && pendingAsks.isEmpty) {
    return FloatingBottomOverlayLayout(
      dock: composerWidget,
      askStrip: buildRuntimeInputCards(),
    );
  }

  final focusedAskIdx = focusedAskSeq != null
      ? pendingAsks.indexWhere((a) => a.seq == focusedAskSeq)
      : 0;
  final effectiveAskIdx = focusedAskIdx >= 0 ? focusedAskIdx : 0;
  final focusedAsk = pendingAsks.isNotEmpty
      ? pendingAsks[effectiveAskIdx]
      : null;

  return ListenableBuilder(
    listenable: Listenable.merge([
      scrollAnchorNotifier,
      dockHeightNotifier,
      mentionPopupVisibleNotifier,
    ]),
    builder: (context, dockChild) {
      final anchor = scrollAnchorNotifier.value;
      final dockHeight =
          dockHeightNotifier.value + AppSystemUi.bottomSafeInset(context);
      final mentionOpen = mentionPopupVisibleNotifier.value;
      final remainingHeight = viewportConstraints.maxHeight - dockHeight;
      final narrowKeyboard = keyboardOpen && remainingHeight < 220;
      final showAskStrip = !keyboardOpen && !mentionOpen && focusedAsk != null;
      final runtimeInputs = !mentionOpen ? buildRuntimeInputCards() : null;
      final Widget? combinedAskStrip = (showAskStrip || runtimeInputs != null)
          ? Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (showAskStrip)
                  BotGroupPendingAskFloatingStrip(
                    question: focusedAsk.question,
                    senderName: focusedAsk.senderName,
                    totalCount: pendingAsks.length,
                    currentIndex: effectiveAskIdx,
                    onPrev: pendingAsks.length >= 2
                        ? () {
                            final nextIdx =
                                (effectiveAskIdx - 1 + pendingAsks.length) %
                                pendingAsks.length;
                            focusAsk(pendingAsks[nextIdx].seq);
                          }
                        : null,
                    onNext: pendingAsks.length >= 2
                        ? () {
                            final nextIdx =
                                (effectiveAskIdx + 1) % pendingAsks.length;
                            focusAsk(pendingAsks[nextIdx].seq);
                          }
                        : null,
                    onLocate: () => unawaited(jumpToMessageSeq(focusedAsk.seq)),
                    onOpenSheet: () => unawaited(
                      showBotGroupAskOverviewSheet(
                        context,
                        question:
                            (focusedAsk.question.trim().isNotEmpty ||
                                focusedAsk.options.isNotEmpty)
                            ? focusedAsk.question
                            : context.tr('请回复确认此问题'),
                        options: focusedAsk.options,
                        senderName: focusedAsk.senderName,
                        onConfirmReply: (text) => ask.sendAskReply(
                          text,
                          askSeq: focusedAsk.seq,
                          askId: focusedAsk.messageId,
                        ),
                        onPrefillReply: (text) => prefillDraftAndFocus(
                          text,
                          askTarget: PendingAskReplyTarget(
                            seq: focusedAsk.seq,
                            id: focusedAsk.messageId,
                            senderName: focusedAsk.senderName,
                            question: focusedAsk.question,
                          ),
                        ),
                        onDismiss: () => ask.dismissAsk(focusedAsk.seq),
                      ),
                    ),
                  ),
                if (showAskStrip && runtimeInputs != null)
                  const SizedBox(height: 8),
                if (runtimeInputs != null) Flexible(child: runtimeInputs),
              ],
            )
          : null;
      final showJumpBtn =
          !mentionOpen &&
          !narrowKeyboard &&
          (anchor.showJump || anchor.unread > 0);
      return FloatingBottomOverlayLayout(
        dock: dockChild!,
        askStrip: combinedAskStrip,
        jumpButton: showJumpBtn
            ? AppFloatingJumpBottomButton(
                buttonKey: const ValueKey('botgroup-jump-bottom-btn'),
                hasUnread: anchor.unread > 0,
                label: anchor.unread > 0
                    ? SessionText.unreadNewMessages(anchor.unread)
                    : context.tr('回到底部'),
                onPressed: () {
                  tick();
                  scrollToBottom();
                },
              )
            : null,
      );
    },
    child: composerWidget,
  );
}
