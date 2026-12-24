import 'botgroup.dart';
import 'taskbot.dart';

/// 主工作区三大主对话视图类型（不含设置页、二级管理页、预览页与弹窗）。
enum LastActiveMainTargetKind {
  session('session'),
  taskbot('taskbot'),
  botgroup('botgroup');

  const LastActiveMainTargetKind(this.wireValue);

  final String wireValue;

  static LastActiveMainTargetKind? tryParse(String? raw) {
    return switch (raw?.trim()) {
      'session' => LastActiveMainTargetKind.session,
      'taskbot' => LastActiveMainTargetKind.taskbot,
      'botgroup' => LastActiveMainTargetKind.botgroup,
      _ => null,
    };
  }
}

/// 按空间持久化最近一次停留的主对话视图记录；附带轻量对象快照以实现冷启动零闪烁直达。
class LastActiveMainTarget {
  const LastActiveMainTarget({
    required this.kind,
    required this.targetId,
    this.taskBot,
    this.botGroup,
  });

  factory LastActiveMainTarget.session(String sessionId) =>
      LastActiveMainTarget(
        kind: LastActiveMainTargetKind.session,
        targetId: sessionId.trim(),
      );

  factory LastActiveMainTarget.taskbot(TaskBotModel bot) =>
      LastActiveMainTarget(
        kind: LastActiveMainTargetKind.taskbot,
        targetId: bot.id.trim(),
        taskBot: bot,
      );

  factory LastActiveMainTarget.botgroup(BotGroupModel group) =>
      LastActiveMainTarget(
        kind: LastActiveMainTargetKind.botgroup,
        targetId: group.id.trim(),
        botGroup: group,
      );

  final LastActiveMainTargetKind kind;
  final String targetId;
  final TaskBotModel? taskBot;
  final BotGroupModel? botGroup;

  bool matches(LastActiveMainTargetKind otherKind, String otherId) =>
      kind == otherKind && targetId == otherId.trim();

  Map<String, dynamic> toJson() => {
    'kind': kind.wireValue,
    'targetId': targetId,
    if (kind == LastActiveMainTargetKind.taskbot && taskBot != null)
      'taskBot': taskBot!.toJson(),
    if (kind == LastActiveMainTargetKind.botgroup && botGroup != null)
      'botGroup': botGroup!.toJson(),
  };

  static LastActiveMainTarget? tryFromJson(dynamic raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final kind = LastActiveMainTargetKind.tryParse(json['kind']?.toString());
    final targetId = json['targetId']?.toString().trim() ?? '';
    if (kind == null || targetId.isEmpty) {
      return null;
    }

    TaskBotModel? taskBot;
    if (kind == LastActiveMainTargetKind.taskbot && json['taskBot'] is Map) {
      try {
        final parsed = TaskBotModel.fromJson(
          (json['taskBot'] as Map).cast<String, dynamic>(),
        );
        if (parsed.id.trim() == targetId) {
          taskBot = parsed;
        }
      } catch (_) {
        // 快照损坏时降级为仅按 ID 拉取列表后再恢复。
      }
    }

    BotGroupModel? botGroup;
    if (kind == LastActiveMainTargetKind.botgroup && json['botGroup'] is Map) {
      try {
        final parsed = BotGroupModel.fromJson(
          (json['botGroup'] as Map).cast<String, dynamic>(),
        );
        if (parsed.id.trim() == targetId) {
          botGroup = parsed;
        }
      } catch (_) {
        // 快照损坏时降级为仅按 ID 拉取列表后再恢复。
      }
    }

    return LastActiveMainTarget(
      kind: kind,
      targetId: targetId,
      taskBot: taskBot,
      botGroup: botGroup,
    );
  }
}
