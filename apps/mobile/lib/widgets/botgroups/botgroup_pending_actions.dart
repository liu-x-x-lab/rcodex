import 'package:flutter/material.dart';

import '../../theme/app_modal_style.dart';
import '../app_modal_bottom_sheet.dart';

import '../../features/botgroups/state/botgroup_pending_action.dart';
export '../../features/botgroups/state/botgroup_pending_action.dart';

Future<BotGroupPendingAction?> chooseBotGroupPendingAction(
  BuildContext context,
  List<BotGroupPendingAction> actions,
) {
  return showAppModalBottomSheet<BotGroupPendingAction>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: AppModalStyle.lightMenuSheetMaxHeightRatio,
    builder: (sheetContext) => ListView.builder(
      shrinkWrap: true,
      itemCount: actions.length,
      itemBuilder: (context, index) {
        final action = actions[index];
        final summary =
            action.input?.questions.first.question ?? action.approval!.summary;
        return ListTile(
          key: ValueKey(action.identity),
          leading: Icon(
            action.isInput
                ? Icons.question_answer_outlined
                : Icons.shield_outlined,
          ),
          title: Text('${action.label} · ${action.activity.botName}'),
          subtitle: summary.isEmpty
              ? null
              : Text(summary, maxLines: 2, overflow: TextOverflow.ellipsis),
          trailing: const Icon(Icons.chevron_right),
          onTap: () {
            if (ModalRoute.of(sheetContext)?.isCurrent == true) {
              Navigator.of(sheetContext).pop(action);
            }
          },
        );
      },
    ),
  );
}
