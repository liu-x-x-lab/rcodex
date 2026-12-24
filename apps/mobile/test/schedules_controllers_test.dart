import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/schedules/state/schedule_editor_controller.dart';
import 'package:remote_vibecoding_mobile/features/schedules/state/schedule_run_detail_controller.dart';
import 'package:remote_vibecoding_mobile/features/schedules/state/schedule_task_detail_controller.dart';
import 'package:remote_vibecoding_mobile/features/schedules/state/schedules_list_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/schedule_configuration.dart';
import 'package:remote_vibecoding_mobile/models/scheduled_task.dart';

class _Repository extends ScheduleRepository {
  _Repository()
    : super(
        namespaceId: 'space',
        config: const AuthConfig(
          baseUrl: 'https://example.test',
          username: 'u',
          token: 't',
        ),
      );
  final pages = <Completer<SchedulePage<ScheduledTask>>>[];
  final write = Completer<ScheduledTask>();
  int writes = 0;
  @override
  Future<SchedulePage<ScheduledTask>> tasks({
    int offset = 0,
    String status = '',
    String search = '',
    String? targetBotId,
    String? targetGroupId,
  }) {
    final page = Completer<SchedulePage<ScheduledTask>>();
    pages.add(page);
    return page.future;
  }

  @override
  Future<void> change(ScheduledTask task, String action) async {
    writes++;
  }

  @override
  Future<ScheduleConfigurationOptionsModel> options() async =>
      ScheduleConfigurationOptionsModel.fromJson({});
  @override
  Future<ScheduledTask> save(
    Map<String, dynamic> input, {
    ScheduledTask? existing,
    bool paused = false,
  }) {
    writes++;
    return write.future;
  }
}

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  test('四个控制器均可在初始化前重复释放，释放后初始化无效', () {
    final repo = _Repository();
    for (final c in [
      ScheduleEditorController(repository: repo, task: null),
      ScheduleRunDetailController(repository: repo, runId: 'r'),
      ScheduleTaskDetailController(repository: repo, taskId: 't'),
      SchedulesListController(repository: repo, binding: binding),
    ]) {
      c.dispose();
      c.dispose();
      c.initialize();
      expect(c.active, isFalse);
    }
    expect(repo.pages, isEmpty);
  });
  test('重复初始化和刷新合并，切换筛选后迟到的旧列表无法覆盖', () async {
    final repo = _Repository();
    final list = SchedulesListController(repository: repo, binding: binding);
    addTearDown(list.dispose);
    list.initialize();
    list.initialize();
    await list.load();
    expect(repo.pages, hasLength(1));
    list.filter = 'active';
    list.reset();
    repo.pages.last.complete(
      SchedulePage(
        [
          ScheduledTask.fromJson({'id': 'new'}),
        ],
        total: 1,
        offset: 0,
      ),
    );
    await Future<void>.delayed(Duration.zero);
    repo.pages.first.complete(const SchedulePage([], total: 0, offset: 0));
    await Future<void>.delayed(Duration.zero);
    expect(list.tasks.single.id, 'new');
    expect(list.total, 1);
    expect(list.loading, isFalse);
  });
  test('编辑保存防重入，写入失败保留草稿并允许重试', () async {
    final repo = _Repository();
    final editor = ScheduleEditorController(repository: repo, task: null)
      ..initialize();
    addTearDown(editor.dispose);
    await Future<void>.delayed(Duration.zero);
    editor.changeMode('heartbeat');
    editor.input['prompt'] = '草稿';
    final pending = editor.save((_) => fail('失败不能退出'));
    await editor.save((_) => fail('不能重复保存'));
    expect(repo.writes, 1);
    repo.write.completeError(Exception('保存失败'));
    await pending;
    expect(editor.saving, isFalse);
    expect(editor.error, '保存失败');
    expect(editor.dirty, isTrue);
    expect(editor.input['prompt'], '草稿');
  });
  test('确认执行期间切换任务不再发起写入', () async {
    final repo = _Repository();
    final c = ScheduleTaskDetailController(repository: repo, taskId: 'old');
    c.task = ScheduledTask.fromJson({'id': 'old'});
    final confirm = Completer<bool>();
    final pending = c.act(
      'delete',
      confirm: () => confirm.future,
      openRun: (_) async => fail('不应打开详情'),
      deleted: () => fail('不应退出页面'),
    );
    c.dispose();
    confirm.complete(true);
    await pending;
    expect(repo.writes, 0);
  });
}
