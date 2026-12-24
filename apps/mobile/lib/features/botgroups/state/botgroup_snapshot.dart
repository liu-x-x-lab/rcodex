import '../../../models/botgroup.dart';
import 'botgroup_live_trace_parser.dart';

/// 实时协作 Sheet 订阅快照，供底部实时协作面板实时响应增量同步。
class BotGroupLiveSheetSnapshot {
  const BotGroupLiveSheetSnapshot({
    required this.activities,
    required this.members,
    required this.tracesBySession,
  });

  final List<BotGroupLiveActivityModel> activities;
  final List<BotGroupMemberModel> members;
  final Map<String, BotGroupLiveTrace> tracesBySession;
}
