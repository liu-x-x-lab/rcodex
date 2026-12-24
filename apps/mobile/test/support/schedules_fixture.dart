import 'dart:async';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/schedule_configuration.dart';
import 'package:remote_vibecoding_mobile/models/scheduled_task.dart';
import 'package:remote_vibecoding_mobile/models/scheduled_run.dart';
import 'package:remote_vibecoding_mobile/services/schedule_repository.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_page.dart';
import 'schedule_configuration_fixture.dart';

Map<String, dynamic> taskJson({
  String id = 'task',
  String name = '每日研发进度简报',
  String status = 'active',
  String mode = 'assistant',
}) => {
  ...draftJson()['input'] as Map<String, dynamic>,
  'id': id,
  'version': 7,
  'name': name,
  'status': status,
  'executionMode': mode,
  'prompt': '整理当前项目的研发进展、待处理问题与下一步建议。结果包含清晰的结论和可操作的事项。',
  'description': '工作日早晨查看',
  'trigger': {
    'type': 'cron',
    'expression': '0 9 * * 1,2,3,4,5',
    'timezone': 'Asia/Shanghai',
  },
  'nextRunAt': '2026-10-21T01:00:00Z',
  'lastRunStatus': 'succeeded',
  'maxRuntimeSeconds': 1800,
  'maxHeartbeatWaitSeconds': 600,
  'maxConsecutiveFailures': 5,
  'notificationSummaryMaxChars': 800,
  'notifyOnFailure': true,
  'deliveryMode': 'source_session',
  'expiresAt': '2027-01-01T00:00:00Z',
};
Map<String, dynamic> runJson({
  String id = 'run',
  String status = 'succeeded',
}) => {
  'id': id,
  'scheduleId': 'task',
  'status': status,
  'sessionId': 'execution',
  'plannedAt': '2026-10-20T01:00:00Z',
  'resultSummary': '核心功能已完成，仍有两项需要关注。',
  'providerDisplayName': '服务 A',
  'model': 'a1',
};
Map<String, dynamic> detailsJson({
  String id = 'run',
  bool active = false,
  bool notify = false,
  String source = 'output',
}) => {
  'run': runJson(id: id, status: active ? 'running' : 'succeeded'),
  'scheduleName': '每日研发进度简报',
  'result': {
    'source': active ? 'pending' : source,
    'revision': 'result-1',
    'content': active
        ? ''
        : '### 今日进展\n\n核心功能已完成。\n\n- 定时任务支持暂停和恢复\n- 执行结果可以完整阅读与复制\n\n### 需要关注\n\n请检查目标环境的连接状态。',
  },
  'phase': active
      ? 'model_running'
      : notify
      ? 'notification_retry'
      : 'succeeded',
  'elapsedSeconds': 42,
  'lastActivityAt': '2026-10-20T01:00:42Z',
  'historyState': 'available',
  'entries': [
    {
      'id': 'event-50',
      'sequence': 50,
      'title': '读取项目进展',
      'timestamp': '2026-10-20T01:00:03Z',
      'detail': '已读取项目进度记录',
    },
  ],
  'historyRevision': 'history-1',
  'hasMore': false,
  'notifications': active
      ? []
      : [
          {
            'name': '我的微信',
            'channelId': 'wx',
            'status': notify ? 'failed' : 'delivered',
            'attemptCount': 1,
            if (notify) 'nextAttemptAt': '2026-10-20T01:02:00Z',
          },
        ],
  'refresh': active || notify,
};

class FakeSchedules extends ScheduleRepository {
  FakeSchedules({String namespace = 'space-a'})
    : super(
        namespaceId: namespace,
        config: const AuthConfig(
          baseUrl: 'http://127.0.0.1:1',
          token: 'fake',
          username: 'test',
        ),
      );
  ScheduledTask currentTask = ScheduledTask.fromJson(taskJson());
  int taskReads = 0,
      runReads = 0,
      detailReads = 0,
      saves = 0,
      changes = 0,
      starts = 0;
  List<int> offsets = [];
  int total = 1;
  String? filter;
  String? search;
  Map<String, dynamic>? saved;
  ScheduledTask? savedExisting;
  Object? saveError;
  Object? readError;
  Completer<SchedulePage<ScheduledTask>>? pendingTasks;
  Completer<ScheduledRun>? pendingRun;
  Map<String, dynamic> detailData = detailsJson();
  ScheduledRunDetails? known;
  Completer<ScheduledRunDetails>? pendingDetails;
  final target = RemoteSessionModel.fromJson({
    'id': 'target',
    'title': '项目自动巡检',
    'provider': 'codex',
    'providerConfigId': 'a',
    'modelLabel': 'a1',
    'canResume': true,
  });
  @override
  Future<RemoteSessionModel> targetSession(String id) async => target;
  @override
  Future<SessionPage> targetSessions({String? cursor}) async => SessionPage(
    items: [target],
    nextCursor: null,
    hasMore: false,
    summary: SessionPageSummary.fromSessions([target]),
  );
  @override
  Future<SchedulePage<ScheduledTask>> tasks({
    int offset = 0,
    String status = '',
    String search = '',
    String? targetBotId,
    String? targetGroupId,
  }) async {
    taskReads++;
    offsets.add(offset);
    filter = status;
    this.search = search;
    if (readError != null) throw readError!;
    if (pendingTasks != null) return pendingTasks!.future;
    return SchedulePage(
      total == 1
          ? [currentTask]
          : List.generate(
              offset == 0 ? 50 : 1,
              (i) => ScheduledTask.fromJson(
                taskJson(id: 'task-${offset + i}', name: '任务 ${offset + i}'),
              ),
            ),
      total: total,
      offset: offset,
    );
  }

  @override
  Future<ScheduledTask> task(String id) async => currentTask;
  @override
  Future<SchedulePage<ScheduledRun>> runs({
    int offset = 0,
    String? scheduleId,
    String status = '',
  }) async {
    runReads++;
    return SchedulePage(
      [ScheduledRun.fromJson(runJson(), scheduleName: currentTask.name)],
      total: 1,
      offset: offset,
    );
  }

  @override
  Future<ScheduleConfigurationOptionsModel> options() async =>
      ScheduleConfigurationOptionsModel.fromJson(optionsJson());
  @override
  Future<ScheduledTask> save(
    Map<String, dynamic> input, {
    ScheduledTask? existing,
    bool paused = false,
  }) async {
    saves++;
    saved = input;
    savedExisting = existing;
    if (saveError != null) throw saveError!;
    return ScheduledTask.fromJson({
      ...input,
      'id': 'task',
      'version': 8,
      'status': paused ? 'paused' : 'active',
    });
  }

  @override
  Future<void> change(ScheduledTask task, String action) async {
    changes++;
  }

  @override
  Future<ScheduledRun> runNow(ScheduledTask task) async {
    starts++;
    return pendingRun?.future ?? ScheduledRun.fromJson(runJson());
  }

  @override
  Future<ScheduledRunDetails> details(
    String runId, {
    ScheduledRunDetails? previous,
    int? before,
  }) async {
    detailReads++;
    known = previous;
    if (pendingDetails != null) return pendingDetails!.future;
    return ScheduledRunDetails.fromJson({
      ...detailData,
      'run': {...detailData['run'] as Map, 'id': runId},
    }, previous: previous);
  }
}
