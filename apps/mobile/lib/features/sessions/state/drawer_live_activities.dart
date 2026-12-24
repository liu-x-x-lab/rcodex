import '../../botgroups/state/group_decision_status.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import '../../../models/gateway_namespace.dart';
import '../../../services/apns_push_service.dart';

/// 仅在控制器接纳当前空间的响应后发布活动。
class DrawerLiveActivities {
  const DrawerLiveActivities(this.live, this.namespace);
  final ApnsPushService live;
  final GatewayNamespace namespace;
  void botsUpdated(List<TaskBotModel> bots) {
    if (live.trackingLive) {
      for (final bot in bots) {
        final waiting = bot.pendingApprovalCount > 0;
        // 旧网关可能把群内协作计入 activeTasks。仅有群活动时仍发 idle 回收旧卡。
        final groupSummary = bot.activeSummary?.trim() == '群内协作中';
        final running =
            bot.runningChatCount > 0 ||
            (bot.isRunning &&
                (!groupSummary ||
                    bot.stats.runningScheduleCount > 0 ||
                    (bot.scheduleSummary?.runningCount ?? 0) > 0 ||
                    bot.heartbeatState?.running == true));
        live.activity(
          namespace,
          'taskbot',
          bot.id,
          waiting
              ? 'waiting_approval'
              : running
              ? 'running'
              : 'idle',
          title: bot.name,
          phase: waiting
              ? '等待审批'
              : bot.stats.runningScheduleCount > 0 ||
                    (bot.scheduleSummary?.runningCount ?? 0) > 0
              ? '定时任务'
              : bot.heartbeatState?.running == true
              ? '心跳巡检'
              : bot.runningChatCount > 0
              ? '对话中'
              : '运行中',
          activeWorkers: bot.runningChatCount,
          pendingCount: bot.pendingApprovalCount,
          step: waiting
              ? '${bot.pendingApprovalCount} 项待确认'
              : (groupSummary ? null : bot.activeSummary) ??
                    (bot.runningChatCount > 0
                        ? '${bot.runningChatCount} 个对话运行中'
                        : null),
        );
      }
    }
  }

  void groupsUpdated(List<BotGroupModel> groups) {
    if (live.trackingLive) {
      for (final group in groups) {
        final stats = group.stats;
        final waiting = stats.pendingApprovalCount > 0;
        final workers = stats.activeWorkerCount;
        final ask = stats.hasOpenDecision ? stats.pendingAsks.lastOrNull : null;
        live.activity(
          namespace,
          'botgroup',
          group.id,
          stats.hasOpenDecision
              ? 'waiting_decision'
              : waiting
              ? 'waiting_approval'
              : workers > 0
              ? 'running'
              : 'idle',
          title: group.name,
          phase: stats.hasOpenDecision
              ? '等待拍板'
              : waiting
              ? '等待审批'
              : '$workers人协作',
          step: stats.hasOpenDecision
              ? ask?.question ?? stats.pendingAskQuestion
              : waiting
              ? '${stats.pendingApprovalCount} 项待确认'
              : stats.activeWorkerSummary,
          activeWorkers: workers,
          actorName: ask?.senderName,
          pendingCount: stats.hasOpenDecision
              ? ask?.options.length
              : stats.pendingApprovalCount,
          startedAt: ask?.createdAt,
        );
      }
    }
  }
}
