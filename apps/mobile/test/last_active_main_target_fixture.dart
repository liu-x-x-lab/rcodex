import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';

TaskBotModel buildTargetBot(String id, String name) => TaskBotModel.fromJson({
  'id': id,
  'name': name,
  'description': '助手描述',
  'avatar': {'mascot': 'orca', 'accessory': 'hardhat', 'palette': 'ocean'},
  'provider': 'codex',
  'model': 'gpt-5.4',
  'stats': {'totalTasks': 1, 'activeTasks': 0, 'awaitingConfirmation': 0},
});

BotGroupModel buildTargetGroup(String id, String name) =>
    BotGroupModel.fromJson({
      'id': id,
      'name': name,
      'description': '协作群',
      'members': const [],
      'stats': {'messageCount': 0, 'latestSeq': 0},
    });
