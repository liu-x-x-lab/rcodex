import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/schedule_configuration.dart';
import '../models/scheduled_task.dart';
import '../models/scheduled_run.dart';
import '../models/session_page.dart';
import '../models/remote_session.dart';
import 'gateway_api.dart';
import 'gateway_api_exception.dart';

/// 每个页面树只持有当前空间的仓库，名称缓存不跨空间共享。
class ScheduleRepository {
  ScheduleRepository({
    required this.config,
    required this.namespaceId,
    this.api = const GatewayApi(),
  });
  final AuthConfig config;
  final String namespaceId;
  final GatewayApi api;
  final Map<String, String> _names = {};
  final Map<String, DateTime> _nameTimes = {};

  Future<SessionPage> targetSessions({String? cursor}) => api.fetchSessionPage(
    config,
    visibility: SessionVisibility.active,
    limit: 50,
    cursor: cursor,
  );

  Future<RemoteSessionModel> targetSession(String id) =>
      api.fetchSession(config, id);

  void _remember(ScheduledTask task) {
    _names.remove(task.id);
    _names[task.id] = task.name;
    _nameTimes[task.id] = DateTime.now();
    while (_names.length > 256) {
      _nameTimes.remove(_names.keys.first);
      _names.remove(_names.keys.first);
    }
  }

  Future<SchedulePage<ScheduledTask>> tasks({
    int offset = 0,
    String status = '',
    String search = '',
    String? targetBotId,
    String? targetGroupId,
  }) async {
    final data = await api.scheduleRequest(
      config,
      '/schedules',
      query: {
        'offset': '${offset.clamp(0, 1000000)}',
        'limit': '50',
        if (status.isNotEmpty) 'status': status,
        if (search.isNotEmpty) 'search': search,
        if (targetBotId != null && targetBotId.trim().isNotEmpty)
          'targetBotId': targetBotId.trim(),
        if (targetGroupId != null && targetGroupId.trim().isNotEmpty)
          'targetGroupId': targetGroupId.trim(),
      },
    );
    final items = scheduleObjects(
      data['items'],
    ).map(ScheduledTask.fromJson).toList();
    for (final task in items) {
      _remember(task);
    }
    return SchedulePage(
      items,
      total: (data['total'] as num).toInt(),
      offset: (data['offset'] as num).toInt(),
    );
  }

  Future<ScheduledTask> task(String id) async {
    final data = await api.scheduleRequest(
      config,
      '/schedules/${Uri.encodeComponent(id)}',
    );
    final task = ScheduledTask.fromJson(scheduleMap(data['schedule']));
    _remember(task);
    return task;
  }

  Future<SchedulePage<ScheduledRun>> runs({
    int offset = 0,
    String? scheduleId,
    String status = '',
  }) async {
    final data = await api.scheduleRequest(
      config,
      '/schedule-runs',
      query: {
        'offset': '${offset.clamp(0, 1000000)}',
        'limit': '50',
        'scheduleId': ?scheduleId,
        if (status.isNotEmpty) 'status': status,
      },
    );
    final items = scheduleObjects(data['items']);
    final missing = items
        .map((e) => e['scheduleId']?.toString() ?? '')
        .toSet()
        .where(
          (id) =>
              !_names.containsKey(id) ||
              DateTime.now().difference(_nameTimes[id]!).inSeconds >= 60,
        )
        .toList();
    // 老 Gateway 的运行列表没有名称。每页最多50个，最多4并发；名称缓存256项/60秒。
    var cursor = 0;
    await Future.wait(
      List.generate(4, (_) async {
        while (cursor < missing.length) {
          final id = missing[cursor++];
          try {
            await task(id);
          } on GatewayApiException catch (error) {
            if (error.code == 'schedule_not_found') {
              _remember(
                ScheduledTask.fromJson({
                  'id': id,
                  'name': AppText.current('已删除的任务'),
                }),
              );
            }
          } catch (_) {
            /* 名称读取失败不掩盖已有执行记录，下次再读取。 */
          }
        }
      }),
    );
    return SchedulePage(
      items
          .map(
            (e) =>
                ScheduledRun.fromJson(e, scheduleName: _names[e['scheduleId']]),
          )
          .toList(),
      total: (data['total'] as num).toInt(),
      offset: (data['offset'] as num).toInt(),
    );
  }

  Future<ScheduleConfigurationOptionsModel> options() async =>
      ScheduleConfigurationOptionsModel.fromJson(
        await api.scheduleRequest(config, '/schedule-options'),
      );

  Future<ScheduledTask> save(
    Map<String, dynamic> input, {
    ScheduledTask? existing,
    bool paused = false,
  }) async {
    final data = await api.scheduleRequest(
      config,
      existing == null
          ? '/schedules'
          : '/schedules/${Uri.encodeComponent(existing.id)}',
      method: existing == null ? 'POST' : 'PUT',
      body: {
        'input': input,
        if (existing != null) 'expectedVersion': existing.version,
        if (existing == null && paused) 'status': 'paused',
      },
    );
    final task = ScheduledTask.fromJson(scheduleMap(data['schedule']));
    _remember(task);
    return task;
  }

  Future<void> change(ScheduledTask task, String action) async {
    await api.scheduleRequest(
      config,
      '/schedules/${Uri.encodeComponent(task.id)}${action == 'delete' ? '' : '/$action'}',
      method: action == 'delete' ? 'DELETE' : 'POST',
      body: {'expectedVersion': task.version},
    );
    _names.remove(task.id);
    _nameTimes.remove(task.id);
  }

  Future<ScheduledRun> runNow(ScheduledTask task) async {
    final data = await api.scheduleRequest(
      config,
      '/schedules/${Uri.encodeComponent(task.id)}/run-once',
      method: 'POST',
      body: {'expectedVersion': task.version},
    );
    return ScheduledRun.fromJson(
      scheduleMap(data['run']),
      scheduleName: task.name,
    );
  }

  Future<ScheduledRunDetails> details(
    String runId, {
    ScheduledRunDetails? previous,
    int? before,
  }) async {
    final same = previous?.run.id == runId && before == null;
    final data = await api.scheduleRequest(
      config,
      '/schedule-runs/${Uri.encodeComponent(runId)}/details',
      query: {
        'limit': '50',
        if (same && previous?.historyRevision != null)
          'knownRevision': previous!.historyRevision!,
        if (same && previous?.resultRevision != null)
          'knownResultRevision': previous!.resultRevision!,
        if (before != null) 'beforeSequence': '$before',
      },
    );
    return ScheduledRunDetails.fromJson(data, previous: same ? previous : null);
  }
}
