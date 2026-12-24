import 'package:flutter/material.dart';
import '../../../models/botgroup.dart';
import '../../../l10n/app_text.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/dispatch/callback_views.dart';

Widget withDispatchedSource(
  BuildContext context,
  BotGroupMessageModel msg,
  Widget card, {
  required BotGroupCallbackTaskSummary? task,
  required Map<String, BotGroupTaskCallbackState> receipts,
  required List<BotGroupMessageModel> Function() messages,
  required bool Function() current,
  required Future<void> Function(int) jump,
  required Future<void> Function(
    BotGroupCallbackTaskSummary,
    BotGroupMessageModel,
  )
  replyTo,
  required Future<void> Function(BotGroupDispatchedFromMeta) openSource,
}) {
  final source = msg.dispatchedFrom ?? task?.dispatchedFrom;
  final state = receipts[task?.id] ?? task?.callbackState;
  if (source == null ||
      (msg.dispatchedFrom == null &&
          msg.seq != task?.rootSeq &&
          msg.seq != task?.latestSeq &&
          msg.seq != state?.lastFinalSeq)) {
    return card;
  }
  final retrySeq = (state?.lastFinalSeq ?? 0) > 0
      ? state!.lastFinalSeq
      : task?.latestSeq;
  // 仅在用户点击重试时查找原文，消息行渲染只读索引。
  Future<void> retry() async {
    if (!current() || task == null || retrySeq == null) return;
    BotGroupMessageModel? findReply() => messages()
        .where((m) => m.seq == retrySeq && m.senderType == 'bot')
        .firstOrNull;
    if (findReply() == null) await jump(retrySeq);
    if (!context.mounted || !current()) return;
    final reply = findReply();
    if (reply != null) {
      await replyTo(task, reply);
    } else {
      AppToast.showError(context, context.tr('操作失败，请稍后重试'));
    }
  }

  return Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      CallbackBadge(
        source: source,
        state: state,
        open: () {
          if (current()) openSource(source);
        },
        retry: task != null && retrySeq != null ? retry : null,
      ),
      card,
    ],
  );
}
