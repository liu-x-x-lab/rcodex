import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/schedules/state/target_schedules_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/scheduled_task.dart';
import 'package:remote_vibecoding_mobile/services/schedule_repository.dart';

const config = AuthConfig(
  baseUrl: 'https://example.com',
  username: 'test',
  token: 'test',
);

class _Repo extends ScheduleRepository {
  _Repo() : super(config: configForTest, namespaceId: 'n');
  final pending = <Completer<SchedulePage<ScheduledTask>>>[];
  String? group, bot;
  final actions = <String>[];
  @override
  Future<SchedulePage<ScheduledTask>> tasks({
    int offset = 0,
    String status = '',
    String search = '',
    String? targetBotId,
    String? targetGroupId,
  }) {
    group = targetGroupId;
    bot = targetBotId;
    final request = Completer<SchedulePage<ScheduledTask>>();
    pending.add(request);
    return request.future;
  }

  @override
  Future<void> change(ScheduledTask task, String action) async {
    actions.add(action);
  }
}

const configForTest = config;
void main() {
  late _Repo repo;
  late TargetSchedulesController c;
  final task = ScheduledTask.fromJson({'id': 't', 'status': 'paused'});
  setUp(() {
    repo = _Repo();
    c = TargetSchedulesController(
      config: config,
      namespaceId: 'n',
      mode: TargetScheduleMode.botgroup,
      targetId: 'g',
      targetName: '群',
      api: const TargetSchedulesApi(),
      repository: repo,
      onNotice: (_) {},
      onError: (_) {},
    );
    addTearDown(c.dispose);
  });
  test('只查询当前群且旧请求失败不覆盖新列表', () async {
    final first = c.load(), second = c.load();
    expect(repo.group, 'g');
    expect(repo.bot, isNull);
    repo.pending.last.complete(SchedulePage([task], total: 1, offset: 0));
    await second;
    repo.pending.first.completeError(Exception('old'));
    await first;
    expect(c.tasks.single, task);
    expect(c.errorMessage, isNull);
    expect(c.loading, isFalse);
  });
  test('恢复任务时忽略重复操作，刷新后解锁', () async {
    final action = c.toggleStatus(task);
    await c.deleteTask(task);
    expect(repo.actions, ['resume']);
    repo.pending.single.complete(const SchedulePage([], total: 0, offset: 0));
    await action;
    expect(c.mutating, isFalse);
  });
  test('拒绝小于一分钟的间隔', () async {
    expect(
      await c.create(
        name: '任务',
        prompt: '检查',
        triggerType: 'interval',
        minutes: '0',
        cron: '',
        deliveryMode: 'source_session',
      ),
      isFalse,
    );
    expect(c.mutating, isFalse);
  });
}
