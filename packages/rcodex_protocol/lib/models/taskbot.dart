import 'input_request.dart';
import 'message_usage.dart';
import 'session_attachment.dart';
import 'session_plan_snapshot.dart';

export 'message_usage.dart';

part 'taskbot_entity.dart';
part 'taskbot_chat.dart';
part 'taskbot_dispatch.dart';

class TaskBotAvatarStateMedia {
  const TaskBotAvatarStateMedia({
    required this.mediaUrl,
    this.mediaKind = 'image',
    this.posterUrl,
  });

  final String mediaUrl;
  final String mediaKind;
  final String? posterUrl;

  String? get displayImagePath {
    final url = mediaUrl.trim();
    if (!url.startsWith('/taskbots/avatars/')) return null;
    if (mediaKind == 'video' || url.endsWith('.mp4') || url.endsWith('.webm')) {
      final poster = posterUrl?.trim();
      if (poster != null && poster.startsWith('/taskbots/avatars/')) {
        return poster;
      }
      return null;
    }
    return url;
  }

  Map<String, dynamic> toJson() => {
    'mediaUrl': mediaUrl,
    'mediaKind': mediaKind,
    if (posterUrl != null) 'posterUrl': posterUrl,
  };

  factory TaskBotAvatarStateMedia.fromJson(Map<String, dynamic> json) {
    final rawPoster = json['posterUrl']?.toString().trim();
    return TaskBotAvatarStateMedia(
      mediaUrl: json['mediaUrl']?.toString().trim() ?? '',
      mediaKind: json['mediaKind']?.toString().trim().isNotEmpty == true
          ? json['mediaKind'].toString().trim()
          : 'image',
      posterUrl: rawPoster != null && rawPoster.isNotEmpty ? rawPoster : null,
    );
  }
}

class TaskBotAvatarConfig {
  const TaskBotAvatarConfig({
    this.mascot,
    this.accessory,
    this.palette,
    this.mediaUrl,
    this.mediaKind,
    this.posterUrl,
    this.states = const {},
  });

  final String? mascot;
  final String? accessory;
  final String? palette;
  final String? mediaUrl;
  final String? mediaKind;
  final String? posterUrl;
  final Map<String, TaskBotAvatarStateMedia> states;

  /// App 端可由 Image.network 直接渲染的相对路径：图片/GIF 用原图，小视频用首帧封面图。
  String? get displayImagePath {
    final url = mediaUrl?.trim();
    if (url == null || !url.startsWith('/taskbots/avatars/')) return null;
    if (mediaKind == 'video' || url.endsWith('.mp4') || url.endsWith('.webm')) {
      final poster = posterUrl?.trim();
      if (poster != null && poster.startsWith('/taskbots/avatars/')) {
        return poster;
      }
      return null;
    }
    return url;
  }

  /// 按小助手实时状态解析对应状态头像，未配置时平滑回退到 idle / 主头像。
  String? displayImagePathForState(String? stateKey) {
    if (stateKey != null && stateKey.isNotEmpty) {
      final exact = states[stateKey]?.displayImagePath;
      if (exact != null) return exact;
    }
    final idle = states['idle']?.displayImagePath;
    if (idle != null) return idle;
    return displayImagePath;
  }

  Map<String, dynamic> toJson() => {
    if (mascot != null && mascot!.trim().isNotEmpty) 'mascot': mascot!.trim(),
    if (accessory != null && accessory!.trim().isNotEmpty)
      'accessory': accessory!.trim(),
    if (palette != null && palette!.trim().isNotEmpty)
      'palette': palette!.trim(),
    if (mediaUrl != null) 'mediaUrl': mediaUrl,
    if (mediaKind != null) 'mediaKind': mediaKind,
    if (posterUrl != null) 'posterUrl': posterUrl,
    if (states.isNotEmpty)
      'states': {
        for (final entry in states.entries) entry.key: entry.value.toJson(),
      },
  };

  factory TaskBotAvatarConfig.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const TaskBotAvatarConfig();
    String? pickNullable(Object? value) {
      final trimmed = value?.toString().trim();
      return (trimmed != null && trimmed.isNotEmpty) ? trimmed : null;
    }

    final rawMedia = pickNullable(json['mediaUrl']);
    final rawKind = pickNullable(json['mediaKind']);
    final rawPoster = pickNullable(json['posterUrl']);
    final rawStates = json['states'];
    final parsedStates = <String, TaskBotAvatarStateMedia>{};
    if (rawStates is Map) {
      for (final entry in rawStates.entries) {
        final key = entry.key.toString().trim();
        final value = entry.value;
        if (key.isEmpty || value is! Map) continue;
        final item = TaskBotAvatarStateMedia.fromJson(
          value.cast<String, dynamic>(),
        );
        if (item.mediaUrl.isNotEmpty) {
          parsedStates[key] = item;
        }
      }
    }
    return TaskBotAvatarConfig(
      mascot: pickNullable(json['mascot']),
      accessory: pickNullable(json['accessory']),
      palette: pickNullable(json['palette']),
      mediaUrl: rawMedia,
      mediaKind: rawKind,
      posterUrl: rawPoster,
      states: Map.unmodifiable(parsedStates),
    );
  }
}

class TaskBotMemoryPolicy {
  const TaskBotMemoryPolicy({
    this.autoExtract = true,
    this.autoPersonaBootstrap = true,
  });

  final bool autoExtract;
  final bool autoPersonaBootstrap;

  Map<String, dynamic> toJson() => {
    'autoExtract': autoExtract,
    'autoPersonaBootstrap': autoPersonaBootstrap,
  };

  factory TaskBotMemoryPolicy.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const TaskBotMemoryPolicy();
    return TaskBotMemoryPolicy(
      autoExtract: json['autoExtract'] != false,
      autoPersonaBootstrap: json['autoPersonaBootstrap'] != false,
    );
  }
}

class TaskBotPersonaState {
  const TaskBotPersonaState({
    this.bootstrapStatus = 'pending',
    this.completeness = 0,
    this.missingDimensions = const [],
    this.lastUpdatedAt,
  });

  final String bootstrapStatus;
  final int completeness;
  final List<String> missingDimensions;
  final String? lastUpdatedAt;

  bool get isPending => bootstrapStatus == 'pending';

  Map<String, dynamic> toJson() => {
    'bootstrapStatus': bootstrapStatus,
    'completeness': completeness,
    if (missingDimensions.isNotEmpty) 'missingDimensions': missingDimensions,
    if (lastUpdatedAt != null) 'lastUpdatedAt': lastUpdatedAt,
  };

  factory TaskBotPersonaState.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const TaskBotPersonaState();
    final rawMissing = json['missingDimensions'];
    return TaskBotPersonaState(
      bootstrapStatus: json['bootstrapStatus']?.toString() ?? 'pending',
      completeness: (json['completeness'] as num?)?.toInt() ?? 0,
      missingDimensions: rawMissing is List
          ? rawMissing
                .map((e) => e.toString())
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : const [],
      lastUpdatedAt: json['lastUpdatedAt']?.toString(),
    );
  }
}

class TaskBotMemoryState {
  const TaskBotMemoryState({
    this.lastExtractedAt,
    this.lastExtractedCount = 0,
    this.lastExtractedSummary,
    this.dailyLogCount = 0,
  });

  final String? lastExtractedAt;
  final int lastExtractedCount;
  final String? lastExtractedSummary;
  final int dailyLogCount;

  factory TaskBotMemoryState.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const TaskBotMemoryState();
    return TaskBotMemoryState(
      lastExtractedAt: json['lastExtractedAt']?.toString(),
      lastExtractedCount: (json['lastExtractedCount'] as num?)?.toInt() ?? 0,
      lastExtractedSummary: json['lastExtractedSummary']?.toString(),
      dailyLogCount: (json['dailyLogCount'] as num?)?.toInt() ?? 0,
    );
  }
}

class TaskBotStats {
  const TaskBotStats({
    this.totalTasks = 0,
    this.activeTasks = 0,
    this.awaitingConfirmation = 0,
    this.pendingInputCount = 0,
    this.runningScheduleCount = 0,
    this.knowledgeFileCount = 0,
  });

  final int totalTasks;
  final int activeTasks;
  final int awaitingConfirmation;
  final int pendingInputCount;
  final int runningScheduleCount;
  final int knowledgeFileCount;

  Map<String, dynamic> toJson() => {
    'totalTasks': totalTasks,
    'activeTasks': activeTasks,
    'awaitingConfirmation': awaitingConfirmation,
    if (pendingInputCount > 0) 'pendingInputCount': pendingInputCount,
    if (runningScheduleCount > 0) 'runningScheduleCount': runningScheduleCount,
    'knowledgeFileCount': knowledgeFileCount,
  };

  factory TaskBotStats.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const TaskBotStats();
    return TaskBotStats(
      totalTasks: (json['totalTasks'] as num?)?.toInt() ?? 0,
      activeTasks: (json['activeTasks'] as num?)?.toInt() ?? 0,
      awaitingConfirmation:
          (json['awaitingConfirmation'] as num?)?.toInt() ?? 0,
      pendingInputCount: (json['pendingInputCount'] as num?)?.toInt() ?? 0,
      runningScheduleCount:
          (json['runningScheduleCount'] as num?)?.toInt() ?? 0,
      knowledgeFileCount: (json['knowledgeFileCount'] as num?)?.toInt() ?? 0,
    );
  }

  TaskBotStats copyWith({
    int? totalTasks,
    int? activeTasks,
    int? awaitingConfirmation,
    int? pendingInputCount,
    int? runningScheduleCount,
    int? knowledgeFileCount,
  }) {
    return TaskBotStats(
      totalTasks: totalTasks ?? this.totalTasks,
      activeTasks: activeTasks ?? this.activeTasks,
      awaitingConfirmation: awaitingConfirmation ?? this.awaitingConfirmation,
      pendingInputCount: pendingInputCount ?? this.pendingInputCount,
      runningScheduleCount: runningScheduleCount ?? this.runningScheduleCount,
      knowledgeFileCount: knowledgeFileCount ?? this.knowledgeFileCount,
    );
  }
}

class TaskBotHeartbeatActiveHours {
  const TaskBotHeartbeatActiveHours({
    this.enabled = false,
    this.start = '09:00',
    this.end = '22:00',
    this.timezone = 'Asia/Shanghai',
  });

  final bool enabled;
  final String start;
  final String end;
  final String timezone;

  Map<String, dynamic> toJson() => {
    'enabled': enabled,
    'start': start,
    'end': end,
    'timezone': timezone,
  };

  factory TaskBotHeartbeatActiveHours.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const TaskBotHeartbeatActiveHours();
    return TaskBotHeartbeatActiveHours(
      enabled: json['enabled'] == true,
      start: json['start']?.toString() ?? '09:00',
      end: json['end']?.toString() ?? '22:00',
      timezone: json['timezone']?.toString() ?? 'Asia/Shanghai',
    );
  }
}

class TaskBotHeartbeatConfig {
  const TaskBotHeartbeatConfig({
    this.enabled = false,
    this.everyMinutes = 30,
    this.activeHours = const TaskBotHeartbeatActiveHours(),
    this.suppressOk = true,
    this.skipWhenBusy = true,
    this.notifyOnAlert = true,
    this.model,
    this.maxConsecutiveFailures = 3,
  });

  final bool enabled;
  final int everyMinutes;
  final TaskBotHeartbeatActiveHours activeHours;
  final bool suppressOk;
  final bool skipWhenBusy;
  final bool notifyOnAlert;
  final String? model;
  final int maxConsecutiveFailures;

  Map<String, dynamic> toJson() => {
    'enabled': enabled,
    'everyMinutes': everyMinutes,
    'activeHours': activeHours.toJson(),
    'suppressOk': suppressOk,
    'skipWhenBusy': skipWhenBusy,
    'notifyOnAlert': notifyOnAlert,
    if (model != null && model!.trim().isNotEmpty) 'model': model!.trim(),
    'maxConsecutiveFailures': maxConsecutiveFailures,
  };

  factory TaskBotHeartbeatConfig.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const TaskBotHeartbeatConfig();
    return TaskBotHeartbeatConfig(
      enabled: json['enabled'] == true,
      everyMinutes: (json['everyMinutes'] as num?)?.toInt() ?? 30,
      activeHours: TaskBotHeartbeatActiveHours.fromJson(
        json['activeHours'] is Map
            ? (json['activeHours'] as Map).cast<String, dynamic>()
            : null,
      ),
      suppressOk: json['suppressOk'] != false,
      skipWhenBusy: json['skipWhenBusy'] != false,
      notifyOnAlert: json['notifyOnAlert'] != false,
      model: json['model']?.toString(),
      maxConsecutiveFailures:
          (json['maxConsecutiveFailures'] as num?)?.toInt() ?? 3,
    );
  }
}

class TaskBotHeartbeatRunRecord {
  const TaskBotHeartbeatRunRecord({
    required this.id,
    required this.startedAt,
    this.finishedAt,
    required this.outcome,
    this.summary,
    this.trigger = 'interval',
  });

  final String id;
  final String startedAt;
  final String? finishedAt;
  final String outcome;
  final String? summary;
  final String trigger;

  factory TaskBotHeartbeatRunRecord.fromJson(Map<String, dynamic> json) {
    return TaskBotHeartbeatRunRecord(
      id: json['id']?.toString() ?? '',
      startedAt: json['startedAt']?.toString() ?? '',
      finishedAt: json['finishedAt']?.toString(),
      outcome: json['outcome']?.toString() ?? 'ok_silent',
      summary: json['summary']?.toString(),
      trigger: json['trigger']?.toString() ?? 'interval',
    );
  }
}

class TaskBotHeartbeatState {
  const TaskBotHeartbeatState({
    this.running = false,
    this.lastRunAt,
    this.lastOutcome,
    this.lastSummary,
    this.nextRunAt,
    this.consecutiveFailures = 0,
    this.recentRuns = const [],
  });

  final bool running;
  final String? lastRunAt;
  final String? lastOutcome;
  final String? lastSummary;
  final String? nextRunAt;
  final int consecutiveFailures;
  final List<TaskBotHeartbeatRunRecord> recentRuns;

  factory TaskBotHeartbeatState.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const TaskBotHeartbeatState();
    final rawRuns = json['recentRuns'];
    return TaskBotHeartbeatState(
      running: json['running'] == true,
      lastRunAt: json['lastRunAt']?.toString(),
      lastOutcome: json['lastOutcome']?.toString(),
      lastSummary: json['lastSummary']?.toString(),
      nextRunAt: json['nextRunAt']?.toString(),
      consecutiveFailures: (json['consecutiveFailures'] as num?)?.toInt() ?? 0,
      recentRuns: rawRuns is List
          ? rawRuns
                .whereType<Map>()
                .map(
                  (e) => TaskBotHeartbeatRunRecord.fromJson(
                    e.cast<String, dynamic>(),
                  ),
                )
                .toList(growable: false)
          : const [],
    );
  }
}

class TaskBotHeartbeatView {
  const TaskBotHeartbeatView({
    required this.heartbeat,
    required this.state,
    required this.checklist,
  });

  final TaskBotHeartbeatConfig heartbeat;
  final TaskBotHeartbeatState state;
  final String checklist;

  factory TaskBotHeartbeatView.fromJson(Map<String, dynamic> json) {
    return TaskBotHeartbeatView(
      heartbeat: TaskBotHeartbeatConfig.fromJson(
        json['heartbeat'] is Map
            ? (json['heartbeat'] as Map).cast<String, dynamic>()
            : null,
      ),
      state: TaskBotHeartbeatState.fromJson(
        json['state'] is Map
            ? (json['state'] as Map).cast<String, dynamic>()
            : null,
      ),
      checklist: json['checklist']?.toString() ?? '',
    );
  }
}

class TaskBotScheduleSummary {
  const TaskBotScheduleSummary({
    this.activeCount = 0,
    this.runningCount = 0,
    this.nextRunAt,
  });

  final int activeCount;
  final int runningCount;
  final String? nextRunAt;

  Map<String, dynamic> toJson() => {
    'activeCount': activeCount,
    'runningCount': runningCount,
    if (nextRunAt != null) 'nextRunAt': nextRunAt,
  };

  factory TaskBotScheduleSummary.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const TaskBotScheduleSummary();
    return TaskBotScheduleSummary(
      activeCount: (json['activeCount'] as num?)?.toInt() ?? 0,
      runningCount: (json['runningCount'] as num?)?.toInt() ?? 0,
      nextRunAt: json['nextRunAt']?.toString(),
    );
  }
}

class TaskBotChatMessagePage {
  const TaskBotChatMessagePage({
    this.hasMore = false,
    this.nextBeforeMessageId,
    this.totalCount = 0,
  });

  final bool hasMore;
  final String? nextBeforeMessageId;
  final int totalCount;

  factory TaskBotChatMessagePage.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const TaskBotChatMessagePage();
    return TaskBotChatMessagePage(
      hasMore: json['hasMore'] == true,
      nextBeforeMessageId: json['nextBeforeMessageId']?.toString(),
      totalCount: (json['totalCount'] as num?)?.toInt() ?? 0,
    );
  }
}

class TaskBotSkillBindingModel {
  const TaskBotSkillBindingModel({
    required this.id,
    required this.name,
    required this.path,
    this.description = '',
    this.note = '',
  });

  final String id;
  final String name;
  final String path;
  final String description;
  final String note;

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'path': path,
    if (description.trim().isNotEmpty) 'description': description.trim(),
    if (note.trim().isNotEmpty) 'note': note.trim(),
  };

  factory TaskBotSkillBindingModel.fromJson(Map<String, dynamic> json) {
    final id = json['id']?.toString().trim() ?? '';
    final name = json['name']?.toString().trim() ?? '';
    return TaskBotSkillBindingModel(
      id: id,
      name: name.isNotEmpty ? name : id,
      path: json['path']?.toString().trim() ?? '',
      description: json['description']?.toString().trim() ?? '',
      note: json['note']?.toString().trim() ?? '',
    );
  }
}

class TaskBotAvailableSkillModel {
  const TaskBotAvailableSkillModel({
    required this.id,
    required this.name,
    required this.path,
    this.description = '',
    this.source = 'agents',
  });

  final String id;
  final String name;
  final String path;
  final String description;
  final String source;

  factory TaskBotAvailableSkillModel.fromJson(Map<String, dynamic> json) {
    final id = json['id']?.toString().trim() ?? '';
    final name = json['name']?.toString().trim() ?? '';
    return TaskBotAvailableSkillModel(
      id: id,
      name: name.isNotEmpty ? name : id,
      path: json['path']?.toString().trim() ?? '',
      description: json['description']?.toString().trim() ?? '',
      source: json['source']?.toString().trim() ?? 'agents',
    );
  }
}
