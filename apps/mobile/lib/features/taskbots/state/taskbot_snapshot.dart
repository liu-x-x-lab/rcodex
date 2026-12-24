import '../../../models/taskbot.dart';
import '../../../models/taskbot_process.dart';

/// 智能体实时运行过程快照，供可拖拽过程 Sheet 实时响应增量同步。
class TaskBotLiveSheetSnapshot {
  const TaskBotLiveSheetSnapshot({
    required this.bot,
    required this.activity,
    this.startedAt,
    this.process,
  });

  final TaskBotModel bot;
  final TaskBotLiveActivity? activity;
  final DateTime? startedAt;
  final TaskBotProcess? process;
}
