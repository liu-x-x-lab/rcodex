import 'dart:async';
import 'package:flutter/material.dart';
import '../../../models/botgroup.dart';
import '../../../l10n/app_text.dart';
import '../../../widgets/app_toast.dart';
import 'package:flutter/services.dart';
import '../../../theme/app_modal_style.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/botgroups/botgroup_ask_user_card.dart';
import '../../../widgets/botgroups/botgroup_detail_sheets.dart';
import '../state/botgroup_outbound_models.dart';

Future<bool> confirmDeleteGroup(
  BuildContext context,
  String name,
  Future<void> Function() confirm,
) => showDeleteBotGroupConfirmDialog(
  context,
  groupName: name,
  onConfirm: confirm,
);
Future<void> showMessageLongPressMenu(
  BuildContext context,
  BotGroupMessageModel msg, {
  required bool isPendingAsk,
  required VoidCallback tick,
  required BotGroupCallbackTaskSummary? task,
  required Future<void> Function(
    BotGroupCallbackTaskSummary,
    BotGroupMessageModel,
  )
  returnReply,
  required ValueChanged<BotGroupMessageModel> mention,
  required Future<bool> Function(String, {int? askSeq, String? askId})
  sendAskReply,
  required Future<bool> Function(int) dismissAsk,
  required void Function(String, {PendingAskReplyTarget? askTarget}) prefill,
  required bool Function() current,
}) async {
  if (msg.kind == 'stage_event') return;
  tick();
  final hasText = msg.content.trim().isNotEmpty;
  final isBot = msg.senderType == 'bot' && msg.senderName.trim().isNotEmpty;

  await showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: AppModalStyle.lightMenuSheetMaxHeightRatio,
    builder: (sheetCtx) => SingleChildScrollView(
      child: Column(
        key: ValueKey('botgroup-msg-menu-${msg.seq}'),
        mainAxisSize: MainAxisSize.min,
        children: [
          if (msg.senderType == 'bot' &&
              task?.dispatchedFrom != null &&
              task != null)
            ListTile(
              leading: const Icon(Icons.reply),
              title: Text(
                '${context.tr('回传给')} ${task.dispatchedFrom!.sourceBotName}',
              ),
              onTap: () {
                Navigator.pop(sheetCtx);
                if (current()) unawaited(returnReply(task, msg));
              },
            ),
          if (hasText)
            ListTile(
              leading: const Icon(Icons.copy_rounded),
              title: Text(context.tr('复制全文')),
              onTap: () {
                Navigator.of(sheetCtx).pop();
                Clipboard.setData(ClipboardData(text: msg.content));
                tick();
                AppToast.showSuccess(context, context.tr('已复制'));
              },
            ),
          if (isBot)
            ListTile(
              leading: const Icon(Icons.alternate_email_rounded),
              title: Text('@ ${msg.senderName} ${context.tr('追问')}'),
              onTap: () {
                Navigator.of(sheetCtx).pop();
                if (current()) mention(msg);
              },
            ),
          if (isPendingAsk)
            ListTile(
              leading: const Icon(Icons.help_outline_rounded),
              title: Text(context.tr('打开拍板面板')),
              onTap: () {
                Navigator.of(sheetCtx).pop();
                unawaited(
                  showBotGroupAskOverviewSheet(
                    context,
                    question:
                        (msg.askUserQuestion?.trim().isNotEmpty == true ||
                            msg.askUserOptions.isNotEmpty)
                        ? msg.askUserQuestion
                        : context.tr('请回复确认此问题'),
                    options: msg.askUserOptions,
                    senderName: msg.senderName,
                    onConfirmReply: (text) =>
                        sendAskReply(text, askSeq: msg.seq, askId: msg.id),
                    onPrefillReply: (text) {
                      if (current()) {
                        prefill(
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
                    onDismiss: () => dismissAsk(msg.seq),
                  ),
                );
              },
            ),
          const SizedBox(height: 16),
        ],
      ),
    ),
  );
}
