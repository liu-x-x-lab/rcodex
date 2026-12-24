part of 'botgroup_delegation_cards.dart';

enum _HandoffCardState { running, waitingApproval, completed, idle }

class _ResolvedHandoff {
  const _ResolvedHandoff({
    required this.handoff,
    required this.member,
    required this.targetBotId,
    required this.displayName,
    required this.replyMsg,
    required this.liveAct,
    required this.state,
  });

  final BotGroupHandoffItem handoff;
  final BotGroupMemberModel? member;
  final String? targetBotId;
  final String displayName;
  final BotGroupMessageModel? replyMsg;
  final BotGroupLiveActivityModel? liveAct;
  final _HandoffCardState state;
}

List<_ResolvedHandoff> _resolveAll(BotGroupDelegationCards widget) {
  final liveByBotId = {for (final a in widget.liveActivities) a.botId: a};
  return [
    for (final handoff in widget.handoffs)
      _resolveOne(widget, handoff, liveByBotId),
  ];
}

_ResolvedHandoff _resolveOne(
  BotGroupDelegationCards widget,
  BotGroupHandoffItem handoff,
  Map<String, BotGroupLiveActivityModel> liveByBotId,
) {
  final targetToken = handoff.handle ?? handoff.name ?? handoff.botId ?? '';
  BotGroupMemberModel? member;
  if (handoff.botId != null && handoff.botId!.isNotEmpty) {
    for (final m in widget.members) {
      if (m.botId == handoff.botId) {
        member = m;
        break;
      }
    }
  }
  member ??= resolveBotGroupMemberByToken(targetToken, widget.members);
  final targetBotId = member?.botId ?? handoff.botId;
  final displayName =
      member?.displayName ??
      (handoff.name?.isNotEmpty == true ? handoff.name! : targetToken);

  final replyMsg = findDelegationReply(
    dispatchSeq: widget.dispatchSeq,
    targetBotId: targetBotId,
    targetName: displayName,
    messages: widget.messages,
    members: widget.members,
  );
  final candidateLive = replyMsg == null && targetBotId != null
      ? liveByBotId[targetBotId]
      : null;
  final liveAct = findDelegationLiveActivity(
    dispatchSeq: widget.dispatchSeq,
    targetBotId: targetBotId,
    targetName: displayName,
    liveAct: candidateLive,
    messages: widget.messages,
    members: widget.members,
  );

  final state = liveAct?.status == 'waiting_approval'
      ? _HandoffCardState.waitingApproval
      : liveAct != null
      ? _HandoffCardState.running
      : replyMsg != null
      ? _HandoffCardState.completed
      : _HandoffCardState.idle;

  return _ResolvedHandoff(
    handoff: handoff,
    member: member,
    targetBotId: targetBotId,
    displayName: displayName,
    replyMsg: replyMsg,
    liveAct: liveAct,
    state: state,
  );
}
