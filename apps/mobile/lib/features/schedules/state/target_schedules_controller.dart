import 'package:flutter/foundation.dart';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/scheduled_task.dart';
import '../../../services/gateway_api.dart';
import '../../../services/schedule_repository.dart';

enum TargetScheduleMode { taskbot, botgroup }

typedef TargetSchedulesApi = GatewayApi;

class TargetSchedulesController extends ChangeNotifier {
  TargetSchedulesController({
    required AuthConfig config,
    required String namespaceId,
    required this.mode,
    required this.targetId,
    required this.targetName,
    required GatewayApi api,
    required this.onNotice,
    required this.onError,
    this.onUpdated,
    ScheduleRepository? repository,
  }) : repo =
           repository ??
           ScheduleRepository(
             config: config,
             namespaceId: namespaceId,
             api: api,
           );
  final ScheduleRepository repo;
  final TargetScheduleMode mode;
  final String targetId, targetName;
  final ValueChanged<String> onNotice, onError;
  final VoidCallback? onUpdated;
  bool loading = true, mutating = false;
  String? errorMessage;
  List<ScheduledTask> tasks = const [];
  int _generation = 0;

  bool _disposed = false;
  bool get _active => !_disposed;
  void change(VoidCallback update) {
    if (!_active) return;
    update();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  Future<void> load() async {
    if (!_active) return;
    final generation = ++_generation;
    change(() {
      loading = true;
      errorMessage = null;
    });
    try {
      final page = await repo.tasks(
        targetBotId: mode == TargetScheduleMode.taskbot ? targetId : null,
        targetGroupId: mode == TargetScheduleMode.botgroup ? targetId : null,
      );
      if (!_active || generation != _generation) return;
      change(() {
        tasks = page.items;
        loading = false;
      });
    } catch (error) {
      if (!_active || generation != _generation) return;
      change(() {
        errorMessage = error.toString();
        loading = false;
      });
    }
  }

  Future<void> runNow(ScheduledTask task) => _mutate(() async {
    await repo.runNow(task);
  }, '${AppText.current('已触发')}「${task.name}」');
  Future<void> toggleStatus(ScheduledTask task) {
    final resume = task.status == 'paused';
    return _mutate(
      () => repo.change(task, resume ? 'resume' : 'pause'),
      AppText.current(resume ? '定时任务已恢复' : '定时任务已暂停'),
    );
  }

  Future<void> deleteTask(ScheduledTask task) =>
      _mutate(() => repo.change(task, 'delete'), AppText.current('定时任务已删除'));

  Future<void> _mutate(Future<void> Function() action, String notice) async {
    if (!_active || mutating) return;
    change(() => mutating = true);
    try {
      await action();
      if (!_active) return;
      onNotice(notice);
      onUpdated?.call();
      await load();
    } catch (error) {
      if (_active) onError(error.toString());
    } finally {
      change(() => mutating = false);
    }
  }

  Future<bool> create({
    required String name,
    required String prompt,
    required String triggerType,
    required String minutes,
    required String cron,
    required String deliveryMode,
  }) async {
    if (!_active || mutating) return false;
    name = name.trim();
    prompt = prompt.trim();
    if (name.isEmpty) {
      onError(AppText.current('请填写任务名称'));
      return false;
    }
    if (prompt.isEmpty) {
      onError(AppText.current('请填写执行指令'));
      return false;
    }

    late final Map<String, dynamic> trigger;
    if (triggerType == 'interval') {
      final mins = int.tryParse(minutes.trim()) ?? 0;
      if (mins < 1) {
        onError(AppText.current('间隔时间至少 1 分钟'));
        return false;
      }
      trigger = {
        'type': 'interval',
        'intervalSeconds': mins * 60,
        'timezone': 'Asia/Shanghai',
      };
    } else {
      final expr = cron.trim();
      if (expr.isEmpty) {
        onError(AppText.current('请填写 Cron 表达式'));
        return false;
      }
      trigger = {
        'type': 'cron',
        'expression': expr,
        'timezone': 'Asia/Shanghai',
      };
    }

    final input = <String, dynamic>{
      'name': name,
      'prompt': prompt,
      'executionMode': mode == TargetScheduleMode.taskbot
          ? 'taskbot'
          : 'botgroup',
      'trigger': trigger,
      if (mode == TargetScheduleMode.taskbot) ...{
        'targetBotId': targetId,
        'targetBotName': targetName,
        'deliveryMode': deliveryMode,
      } else ...{
        'targetGroupId': targetId,
        'targetGroupName': targetName,
      },
    };

    change(() => mutating = true);
    try {
      await repo.save(input);
      if (!_active) return false;
      onNotice(AppText.current('定时任务已创建'));
      onUpdated?.call();
      await load();
      return _active;
    } catch (error) {
      if (_active) onError(error.toString());
      return false;
    } finally {
      change(() => mutating = false);
    }
  }
}
