import 'package:meta/meta.dart';

/// 定时任务触发规则模型（1:1 对齐 Console `ScheduleItem.trigger`）。
@immutable
final class ScheduleTriggerModel {
  const ScheduleTriggerModel({
    required this.type,
    this.expression,
    this.runAt,
    this.intervalSeconds,
    this.startsAt,
    this.timezone = 'Asia/Shanghai',
  });

  final String type;
  final String? expression;
  final String? runAt;
  final int? intervalSeconds;
  final String? startsAt;
  final String timezone;

  factory ScheduleTriggerModel.fromJson(Map<String, dynamic> json) {
    final rawInterval = json['intervalSeconds'];
    final interval = rawInterval is int
        ? rawInterval
        : rawInterval is num
        ? rawInterval.round()
        : int.tryParse(rawInterval?.toString() ?? '');
    final tz = json['timezone']?.toString().trim() ?? '';
    return ScheduleTriggerModel(
      type: json['type']?.toString() ?? 'cron',
      expression: json['expression']?.toString(),
      runAt: json['runAt']?.toString(),
      intervalSeconds: interval,
      startsAt: json['startsAt']?.toString(),
      timezone: tz.isEmpty ? 'Asia/Shanghai' : tz,
    );
  }

  Map<String, dynamic> toJson() {
    if (type == 'once') {
      return {
        'type': 'once',
        if ((runAt?.trim() ?? '').isNotEmpty) 'runAt': runAt!.trim(),
        'timezone': timezone,
      };
    }
    if (type == 'interval') {
      return {
        'type': 'interval',
        'intervalSeconds': intervalSeconds ?? 1800,
        'timezone': timezone,
      };
    }
    return {
      'type': 'cron',
      'expression': (expression?.trim() ?? '').isEmpty
          ? '0 9 * * *'
          : expression!.trim(),
      'timezone': timezone,
    };
  }
}

/// 定时任务执行记录（1:1 对齐 Console `ScheduleRunItem`）。
@immutable
final class ScheduleRunItemModel {
  const ScheduleRunItemModel({
    required this.id,
    required this.scheduleId,
    this.plannedAt,
    this.startedAt,
    this.finishedAt,
    this.createdAt,
    this.updatedAt,
    required this.status,
    this.provider,
    this.model,
    this.resultSummary,
    this.summary,
    this.errorCode,
    this.error,
    this.errorMessage,
  });

  final String id;
  final String scheduleId;
  final String? plannedAt;
  final String? startedAt;
  final String? finishedAt;
  final String? createdAt;
  final String? updatedAt;
  final String status;
  final String? provider;
  final String? model;
  final String? resultSummary;
  final String? summary;
  final String? errorCode;
  final String? error;
  final String? errorMessage;

  bool get isActiveRun =>
      status == 'running' || status == 'queued' || status == 'waiting_session';

  String get displayTimestampIso => createdAt ?? plannedAt ?? startedAt ?? '';

  String get displayModel => (model?.trim() ?? '').isNotEmpty
      ? model!.trim()
      : ((provider?.trim() ?? '').isNotEmpty ? provider!.trim() : '—');

  /// 合并前端兼容字段 `error`、后端字段 `errorMessage` 与错误码 `errorCode`。
  String? get resolvedError =>
      _firstNonEmptyText([error, errorMessage, errorCode]);

  /// 摘要回退链：error || errorMessage || errorCode || resultSummary || summary || '—'
  String get displaySummary =>
      _firstNonEmptyText([
        error,
        errorMessage,
        errorCode,
        resultSummary,
        summary,
      ]) ??
      '—';

  String get statusLabelZh => switch (status) {
    'running' => '运行中',
    'queued' => '排队中',
    'waiting_session' => '等待会话',
    'succeeded' => '成功',
    'failed' => '失败',
    'skipped_busy' => '忙时跳过',
    'needs_attention' => '待处理',
    _ => status,
  };

  factory ScheduleRunItemModel.fromJson(Map<String, dynamic> json) =>
      ScheduleRunItemModel(
        id: json['id']?.toString() ?? '',
        scheduleId: json['scheduleId']?.toString() ?? '',
        plannedAt: json['plannedAt']?.toString(),
        startedAt: json['startedAt']?.toString(),
        finishedAt: json['finishedAt']?.toString(),
        createdAt: json['createdAt']?.toString(),
        updatedAt: json['updatedAt']?.toString(),
        status: json['status']?.toString() ?? '',
        provider: json['provider']?.toString(),
        model: json['model']?.toString(),
        resultSummary: json['resultSummary']?.toString(),
        summary: json['summary']?.toString(),
        errorCode: json['errorCode']?.toString(),
        error: json['error']?.toString(),
        errorMessage: json['errorMessage']?.toString(),
      );
}

@immutable
final class ScheduleRunDetailsModel {
  const ScheduleRunDetailsModel({
    this.run,
    this.output,
    this.summary,
    this.error,
  });

  final ScheduleRunItemModel? run;
  final String? output;
  final String? summary;
  final String? error;

  factory ScheduleRunDetailsModel.fromJson(Map<String, dynamic> json) {
    final rawRun = json['run'];
    final parsedRun = rawRun is Map
        ? ScheduleRunItemModel.fromJson(rawRun.cast<String, dynamic>())
        : null;
    final rawResult = json['result'];
    final resultContent = rawResult is Map
        ? rawResult['content']?.toString()
        : null;
    final output = _firstNonEmptyText([
      resultContent,
      json['output']?.toString(),
    ]);
    final summary = _firstNonEmptyText([
      json['summary']?.toString(),
      parsedRun?.resultSummary,
      parsedRun?.summary,
    ]);
    final error = _firstNonEmptyText([
      json['error']?.toString(),
      json['errorMessage']?.toString(),
      parsedRun?.error,
      parsedRun?.errorMessage,
      parsedRun?.errorCode,
    ]);
    return ScheduleRunDetailsModel(
      run: parsedRun,
      output: output,
      summary: summary,
      error: error,
    );
  }
}

String? _firstNonEmptyText(Iterable<String?> candidates) {
  for (final candidate in candidates) {
    final text = candidate?.trim() ?? '';
    if (text.isNotEmpty) return candidate;
  }
  return null;
}

/// 定时任务条目模型（1:1 对齐 Console `ScheduleItem`）。
@immutable
final class ScheduleItemModel {
  const ScheduleItemModel({
    required this.id,
    required this.version,
    required this.name,
    this.description,
    required this.status,
    this.executionMode,
    this.deliveryMode,
    this.workspacePath,
    this.targetBotId,
    this.targetBotName,
    this.targetGroupId,
    this.targetGroupName,
    this.targetMentions = const [],
    this.provider,
    this.providerConfigId,
    this.providerDisplayName,
    this.model,
    required this.prompt,
    this.trigger,
    this.notificationChannelIds = const [],
    this.nextRunAt,
    this.lastRunAt,
    this.lastRunStatus,
    this.consecutiveFailures = 0,
    this.activeRun,
  });

  final String id;
  final int version;
  final String name;
  final String? description;
  final String status;
  final String? executionMode;
  final String? deliveryMode;
  final String? workspacePath;
  final String? targetBotId;
  final String? targetBotName;
  final String? targetGroupId;
  final String? targetGroupName;
  final List<String> targetMentions;
  final String? provider;
  final String? providerConfigId;
  final String? providerDisplayName;
  final String? model;
  final String prompt;
  final ScheduleTriggerModel? trigger;
  final List<String> notificationChannelIds;
  final String? nextRunAt;
  final String? lastRunAt;
  final String? lastRunStatus;
  final int consecutiveFailures;
  final ScheduleRunItemModel? activeRun;

  bool get isRunning => activeRun?.isActiveRun ?? false;
  bool get isActive => status == 'active';

  String get modeLabel {
    if (executionMode == 'taskbot') {
      final botName = targetBotName?.trim() ?? '';
      return botName.isNotEmpty ? '智能体 · $botName' : '智能体';
    }
    if (executionMode == 'botgroup') {
      final grpName = targetGroupName?.trim() ?? '';
      return grpName.isNotEmpty ? '协作群 · $grpName' : '协作群';
    }
    if (executionMode == 'development') return '研发会话';
    if (executionMode == 'heartbeat') return '会话续跑';
    return '日常助手';
  }

  String get displayModel {
    if (executionMode == 'botgroup') return '跟随群成员配置';
    for (final item in [model, providerDisplayName, provider]) {
      final text = item?.trim() ?? '';
      if (text.isNotEmpty) return text;
    }
    return '跟随目标配置';
  }

  factory ScheduleItemModel.fromJson(Map<String, dynamic> json) {
    final rawVersion = json['version'];
    final version = rawVersion is int
        ? rawVersion
        : rawVersion is num
        ? rawVersion.round()
        : int.tryParse(rawVersion?.toString() ?? '') ?? 1;
    final rawFailures = json['consecutiveFailures'];
    final failures = rawFailures is int
        ? rawFailures
        : rawFailures is num
        ? rawFailures.round()
        : int.tryParse(rawFailures?.toString() ?? '') ?? 0;
    final rawTrigger = json['trigger'];
    final rawActiveRun = json['activeRun'];
    return ScheduleItemModel(
      id: json['id']?.toString() ?? '',
      version: version,
      name: json['name']?.toString() ?? '',
      description: json['description']?.toString(),
      status: json['status']?.toString() ?? 'active',
      executionMode: json['executionMode']?.toString(),
      deliveryMode: json['deliveryMode']?.toString(),
      workspacePath: json['workspacePath']?.toString(),
      targetBotId: json['targetBotId']?.toString(),
      targetBotName: json['targetBotName']?.toString(),
      targetGroupId: json['targetGroupId']?.toString(),
      targetGroupName: json['targetGroupName']?.toString(),
      targetMentions: _toStringList(json['targetMentions']),
      provider: json['provider']?.toString(),
      providerConfigId: json['providerConfigId']?.toString(),
      providerDisplayName: json['providerDisplayName']?.toString(),
      model: json['model']?.toString(),
      prompt: json['prompt']?.toString() ?? '',
      trigger: rawTrigger is Map
          ? ScheduleTriggerModel.fromJson(rawTrigger.cast<String, dynamic>())
          : null,
      notificationChannelIds: _toStringList(json['notificationChannelIds']),
      nextRunAt: json['nextRunAt']?.toString(),
      lastRunAt: json['lastRunAt']?.toString(),
      lastRunStatus: json['lastRunStatus']?.toString(),
      consecutiveFailures: failures,
      activeRun: rawActiveRun is Map
          ? ScheduleRunItemModel.fromJson(rawActiveRun.cast<String, dynamic>())
          : null,
    );
  }
}

@immutable
final class ScheduleOptionBotModel {
  const ScheduleOptionBotModel({
    required this.id,
    required this.name,
    required this.enabled,
    this.provider,
    this.model,
  });

  final String id;
  final String name;
  final bool enabled;
  final String? provider;
  final String? model;

  factory ScheduleOptionBotModel.fromJson(Map<String, dynamic> json) =>
      ScheduleOptionBotModel(
        id: json['id']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        enabled: json['enabled'] != false,
        provider: json['provider']?.toString(),
        model: json['model']?.toString(),
      );
}

@immutable
final class ScheduleOptionGroupModel {
  const ScheduleOptionGroupModel({
    required this.id,
    required this.name,
    required this.enabled,
    this.memberCount = 0,
  });

  final String id;
  final String name;
  final bool enabled;
  final int memberCount;

  factory ScheduleOptionGroupModel.fromJson(Map<String, dynamic> json) {
    final rawCount = json['memberCount'];
    final count = rawCount is int
        ? rawCount
        : rawCount is num
        ? rawCount.round()
        : int.tryParse(rawCount?.toString() ?? '') ?? 0;
    return ScheduleOptionGroupModel(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      enabled: json['enabled'] != false,
      memberCount: count,
    );
  }
}

@immutable
final class ScheduleOptionsFullModel {
  const ScheduleOptionsFullModel({
    this.taskbots = const [],
    this.botgroups = const [],
  });

  final List<ScheduleOptionBotModel> taskbots;
  final List<ScheduleOptionGroupModel> botgroups;

  factory ScheduleOptionsFullModel.fromJson(Map<String, dynamic> json) =>
      ScheduleOptionsFullModel(
        taskbots: ((json['taskbots'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) =>
                  ScheduleOptionBotModel.fromJson(item.cast<String, dynamic>()),
            )
            .where((item) => item.id.isNotEmpty)
            .toList(growable: false),
        botgroups: ((json['botgroups'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => ScheduleOptionGroupModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .where((item) => item.id.isNotEmpty)
            .toList(growable: false),
      );
}

/// 定时任务创建与编辑入参（1:1 对齐 Console `ScheduleMutationInput`）。
@immutable
final class ScheduleMutationInput {
  const ScheduleMutationInput({
    required this.name,
    this.description,
    required this.prompt,
    this.triggerType = 'cron',
    this.expression,
    this.runAt,
    this.intervalSeconds,
    this.timezone = 'Asia/Shanghai',
    this.executionMode = 'assistant',
    this.deliveryMode,
    this.workspacePath,
    this.targetBotId,
    this.targetGroupId,
    this.targetMentions = const [],
    this.provider,
    this.providerConfigId,
    this.model,
    this.notificationChannelIds = const [],
  });

  final String name;
  final String? description;
  final String prompt;
  final String triggerType;
  final String? expression;
  final String? runAt;
  final int? intervalSeconds;
  final String timezone;
  final String executionMode;
  final String? deliveryMode;
  final String? workspacePath;
  final String? targetBotId;
  final String? targetGroupId;
  final List<String> targetMentions;
  final String? provider;
  final String? providerConfigId;
  final String? model;
  final List<String> notificationChannelIds;

  Map<String, dynamic> toPayloadInput() {
    final mode = executionMode.trim().isEmpty ? 'assistant' : executionMode;
    final tz = timezone.trim().isEmpty ? 'Asia/Shanghai' : timezone.trim();
    final trigger = switch (triggerType) {
      'once' => {'type': 'once', 'runAt': runAt, 'timezone': tz},
      'interval' => {
        'type': 'interval',
        'intervalSeconds': intervalSeconds ?? 1800,
        'timezone': tz,
      },
      _ => {
        'type': 'cron',
        'expression': (expression?.trim() ?? '').isEmpty
            ? '0 9 * * *'
            : expression!.trim(),
        'timezone': tz,
      },
    };
    final channels = notificationChannelIds
        .map((id) => id.trim())
        .where((id) => id.isNotEmpty)
        .toList(growable: false);

    return <String, dynamic>{
      'name': name.trim(),
      if ((description?.trim() ?? '').isNotEmpty)
        'description': description!.trim(),
      'prompt': prompt.trim(),
      'executionMode': mode,
      if (mode == 'taskbot' && (deliveryMode?.trim() ?? '').isNotEmpty)
        'deliveryMode': deliveryMode!.trim(),
      if (mode == 'development' && (workspacePath?.trim() ?? '').isNotEmpty)
        'workspacePath': workspacePath!.trim(),
      if (mode == 'taskbot' && (targetBotId?.trim() ?? '').isNotEmpty)
        'targetBotId': targetBotId!.trim(),
      if (mode == 'botgroup' && (targetGroupId?.trim() ?? '').isNotEmpty)
        'targetGroupId': targetGroupId!.trim(),
      if (mode == 'botgroup' && targetMentions.isNotEmpty)
        'targetMentions': targetMentions,
      if (mode != 'taskbot' &&
          mode != 'botgroup' &&
          (provider?.trim() ?? '').isNotEmpty)
        'provider': provider!.trim(),
      if (mode != 'taskbot' &&
          mode != 'botgroup' &&
          (providerConfigId?.trim() ?? '').isNotEmpty)
        'providerConfigId': providerConfigId!.trim(),
      if (mode != 'taskbot' &&
          mode != 'botgroup' &&
          (model?.trim() ?? '').isNotEmpty)
        'model': model!.trim(),
      'notificationMode': channels.isNotEmpty ? 'channels' : 'none',
      'notificationChannelIds': channels,
      'trigger': trigger,
    };
  }
}

@immutable
final class NotificationChannelFeishuModel {
  const NotificationChannelFeishuModel({
    this.appIdMasked,
    this.botName,
    this.domain,
    this.adminCount = 0,
  });

  final String? appIdMasked;
  final String? botName;
  final String? domain;
  final int adminCount;

  factory NotificationChannelFeishuModel.fromJson(Map<String, dynamic> json) {
    final rawAdmin = json['adminCount'];
    final adminCount = rawAdmin is int
        ? rawAdmin
        : rawAdmin is num
        ? rawAdmin.round()
        : int.tryParse(rawAdmin?.toString() ?? '') ?? 0;
    return NotificationChannelFeishuModel(
      appIdMasked: json['appIdMasked']?.toString(),
      botName: json['botName']?.toString(),
      domain: json['domain']?.toString(),
      adminCount: adminCount,
    );
  }
}

@immutable
final class NotificationChannelModel {
  const NotificationChannelModel({
    required this.id,
    required this.type,
    required this.name,
    required this.enabled,
    this.status,
    this.recipientConfigured = false,
    this.feishu,
  });

  final String id;
  final String type;
  final String name;
  final bool enabled;
  final String? status;
  final bool recipientConfigured;
  final NotificationChannelFeishuModel? feishu;

  bool get selectableForSchedule => enabled && recipientConfigured;

  factory NotificationChannelModel.fromJson(Map<String, dynamic> json) {
    final rawFeishu = json['feishu'];
    return NotificationChannelModel(
      id: json['id']?.toString() ?? '',
      type: json['type']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      enabled: json['enabled'] == true,
      status: json['status']?.toString(),
      recipientConfigured: json['recipientConfigured'] == true,
      feishu: rawFeishu is Map
          ? NotificationChannelFeishuModel.fromJson(
              rawFeishu.cast<String, dynamic>(),
            )
          : null,
    );
  }
}

@immutable
final class ChannelPluginModel {
  const ChannelPluginModel({
    required this.id,
    required this.name,
    this.packageName,
    this.installed = false,
    this.installedVersion,
    this.recommendedVersion,
    this.enabled = false,
    this.workerStatus,
  });

  final String id;
  final String name;
  final String? packageName;
  final bool installed;
  final String? installedVersion;
  final String? recommendedVersion;
  final bool enabled;
  final String? workerStatus;

  bool get isWorkerRunning =>
      workerStatus == 'running' || workerStatus == 'ready';

  String get displayVersion {
    final installedVer = installedVersion?.trim() ?? '';
    if (installedVer.isNotEmpty) return installedVer;
    final recVer = recommendedVersion?.trim() ?? '';
    return recVer.isNotEmpty ? recVer : '—';
  }

  String get displayStatus {
    final ws = workerStatus?.trim() ?? '';
    if (ws.isNotEmpty) return ws;
    return installed ? '已安装' : '未安装';
  }

  factory ChannelPluginModel.fromJson(Map<String, dynamic> json) =>
      ChannelPluginModel(
        id: json['id']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        packageName: json['packageName']?.toString(),
        installed: json['installed'] == true,
        installedVersion: json['installedVersion']?.toString(),
        recommendedVersion: json['recommendedVersion']?.toString(),
        enabled: json['enabled'] == true,
        workerStatus: json['workerStatus']?.toString(),
      );
}

/// 1:1 复刻 Console `formatScheduleTime`（格式化为本地 `MM/DD HH:mm`，禁止原始 ISO）。
String formatScheduleDateTime(String? iso) {
  final trimmed = iso?.trim() ?? '';
  if (trimmed.isEmpty) return '—';
  final parsed = DateTime.tryParse(trimmed)?.toLocal();
  if (parsed == null) return trimmed;
  final mm = parsed.month.toString().padLeft(2, '0');
  final dd = parsed.day.toString().padLeft(2, '0');
  final hh = parsed.hour.toString().padLeft(2, '0');
  final min = parsed.minute.toString().padLeft(2, '0');
  return '$mm/$dd $hh:$min';
}

/// 1:1 复刻 Console `formatScheduleTrigger`。
String formatScheduleTrigger(ScheduleTriggerModel? trigger) {
  if (trigger == null) return '定时';
  if (trigger.type == 'once') {
    return '单次 · ${formatScheduleDateTime(trigger.runAt)}';
  }
  if (trigger.type == 'interval' && trigger.intervalSeconds != null) {
    final mins = (trigger.intervalSeconds! / 60).round();
    if (mins >= 60 && mins % 60 == 0) {
      return '每 ${mins ~/ 60} 小时';
    }
    return '每 $mins 分钟';
  }
  final expr = trigger.expression?.trim() ?? '';
  return expr.isNotEmpty ? expr : 'cron';
}

List<String> _toStringList(Object? raw) {
  if (raw is! List) return const [];
  return raw
      .map((item) => item?.toString().trim() ?? '')
      .where((item) => item.isNotEmpty)
      .toList(growable: false);
}
