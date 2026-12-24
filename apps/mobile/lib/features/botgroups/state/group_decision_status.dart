import '../../../models/botgroup.dart';

// 新协议以未决列表为准，避免已解决的旧标志继续触发红点。
extension GroupDecisionStatus on BotGroupStatsModel {
  bool get hasOpenDecision =>
      hasPendingAsksField ? pendingAsks.isNotEmpty : pendingAsk;
}
