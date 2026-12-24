import '../../../models/botgroup.dart';
import '../../../models/input_request.dart';
import '../../../l10n/app_text.dart';

/// 胶囊和跳转共用同一份待办，不能仅凭活动状态推断出可提交的请求。
class BotGroupPendingAction {
  const BotGroupPendingAction._(this.activity, {this.input, this.approval});

  final BotGroupLiveActivityModel activity;
  final InputRequestModel? input;
  final BotGroupPendingApprovalModel? approval;

  bool get isInput => input != null;
  String get label => AppText.current(isInput ? '待回答' : '待审批');
  String get action => AppText.current(isInput ? '去回答' : '去审批');
  Object get identity => (
    activity.botId,
    isInput,
    input?.sessionId ?? approval?.sessionId,
    input?.id ?? approval?.id,
  );

  static List<BotGroupPendingAction> collect(
    List<BotGroupLiveActivityModel> activities, {
    InputRequestModel Function(InputRequestModel)? current,
  }) {
    final actions = <Object, BotGroupPendingAction>{};
    for (final activity in activities) {
      final raw = activity.pendingInput;
      final input = raw == null ? null : current?.call(raw) ?? raw;
      if (input != null &&
          input.isPending &&
          input.id.trim().isNotEmpty &&
          input.questions.isNotEmpty) {
        final action = BotGroupPendingAction._(activity, input: input);
        actions[action.identity] = action;
      }
      final approval = activity.pendingApproval;
      if (activity.status == 'waiting_approval' &&
          approval != null &&
          approval.id.trim().isNotEmpty &&
          approval.sessionId.trim().isNotEmpty) {
        final action = BotGroupPendingAction._(activity, approval: approval);
        actions[action.identity] = action;
      }
    }
    return actions.values.toList(growable: false);
  }
}
