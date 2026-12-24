import '../../../models/scheduled_task.dart';
import '../../../models/scheduled_run.dart';
import 'schedule_access.dart';
import '../../shared/state/target_controller.dart';
import 'package:flutter/widgets.dart';
export 'schedule_access.dart' show ScheduleRepository;

class ScheduleTaskDetailController extends TargetController {
  ScheduleTaskDetailController({
    required this.repository,
    required this.taskId,
  });
  final ScheduleRepository repository;
  final String taskId;
  ScheduledTask? task;
  List<ScheduledRun> runs = [];
  bool loading = false;
  bool acting = false;
  String? error;
  int offset = 0;
  int total = 0;

  @override
  void onStart() {
    load();
  }

  Future<void> load({bool more = false}) async {
    if (!active || loading || acting) return;

    change(() {
      loading = true;
      error = null;
    });
    try {
      final latest = more ? task! : await repository.task(taskId);
      if (!active) return;
      final page = await repository.runs(
        scheduleId: taskId,
        offset: more ? offset : 0,
      );
      if (!active) return;
      change(() {
        task = latest;
        runs = more
            ? [
                ...runs,
                ...page.items.where((r) => !runs.any((p) => p.id == r.id)),
              ]
            : page.items;
        offset = page.offset + page.items.length;
        total = page.total;
      });
    } catch (error) {
      if (active) {
        change(() => this.error = scheduleError(error));
      }
    } finally {
      if (active) {
        change(() => loading = false);
      }
    }
  }

  Future<void> act(
    String action, {
    required Future<bool> Function() confirm,
    required Future<void> Function(String) openRun,
    required VoidCallback deleted,
  }) async {
    if (!active || acting || loading || task == null) return;
    final current = task!;
    change(() => acting = true);
    try {
      if (action == 'delete' || action == 'run-once') {
        if (!await confirm() || !active) return;
      }
      if (action == 'run-once') {
        final run = await repository.runNow(current);
        if (!active) return;
        await openRun(run.id);
      } else {
        await repository.change(current, action);
        if (!active) return;
        if (action == 'delete') {
          deleted();
          return;
        }
      }
      if (active) {
        change(() => acting = false);
        await load();
      }
    } catch (error) {
      if (active) {
        change(() => this.error = scheduleError(error, writing: true));
      }
    } finally {
      if (active) change(() => acting = false);
    }
  }
}
