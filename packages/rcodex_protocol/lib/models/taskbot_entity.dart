part of 'taskbot.dart';

String sanitizeTaskBotTag(String raw) => raw
    .replaceAll(RegExp(r'[\x00-\x1f\x7f]'), '')
    .replaceAll(RegExp(r'\s+'), ' ')
    .trim();

List<String> normalizeTaskBotTags(Object? raw) {
  if (raw is! List) return const [];
  final tags = <String>[];
  final seen = <String>{};
  for (final value in raw.whereType<String>()) {
    final tag = String.fromCharCodes(sanitizeTaskBotTag(value).runes.take(16));
    if (tag.isNotEmpty && seen.add(tag.toLowerCase())) tags.add(tag);
    if (tags.length == 5) break;
  }
  return List.unmodifiable(tags);
}

class TaskBotModel {
  const TaskBotModel({
    required this.id,
    required this.name,
    this.description = '',
    this.tags = const [],
    this.pendingApprovalCount = 0,
    this.runningChatCount = 0,
    this.avatar = const TaskBotAvatarConfig(),
    this.skills = const [],
    this.groupDispatchPolicy,
    this.enabled = true,
    this.pinned,
    this.pinnedAt,
    this.executionMode = 'plan-then-execute',
    this.permissionMode,
    this.workspacePath,
    this.provider = 'codex',
    this.providerConfigId,
    this.model,
    this.reasoningEffort,
    this.memoryPolicy = const TaskBotMemoryPolicy(),
    this.personaState,
    this.heartbeat,
    this.heartbeatState,
    this.scheduleSummary,
    this.stats = const TaskBotStats(),
    this.activeSummary,
    this.pendingConfirmSummary,
    this.lastMessagePreview,
    this.lastMessageRole,
    this.lastMessageAt,
    this.lastActiveAt,
    this.createdAt = '',
    this.updatedAt,
  });

  final String id;
  final String name;
  final String description;
  final List<String> tags;
  final int pendingApprovalCount;
  final int runningChatCount;
  final TaskBotAvatarConfig avatar;
  final List<TaskBotSkillBindingModel> skills;
  final TaskBotGroupDispatchPolicy? groupDispatchPolicy;
  final bool enabled;
  final bool? pinned;
  final String? pinnedAt;
  bool get isPinned => pinned == true || pinnedAt?.trim().isNotEmpty == true;
  final String executionMode;
  final String? permissionMode;
  final String? workspacePath;
  final String provider;
  final String? providerConfigId;
  final String? model;
  final String? reasoningEffort;
  final TaskBotMemoryPolicy memoryPolicy;
  final TaskBotPersonaState? personaState;
  final TaskBotHeartbeatConfig? heartbeat;
  final TaskBotHeartbeatState? heartbeatState;
  final TaskBotScheduleSummary? scheduleSummary;
  final TaskBotStats stats;
  final String? activeSummary;
  final String? pendingConfirmSummary;
  final String? lastMessagePreview;
  final String? lastMessageRole;
  final String? lastMessageAt;
  final String? lastActiveAt;
  final String createdAt;
  final String? updatedAt;

  bool get needsAttention =>
      enabled &&
      (stats.awaitingConfirmation > 0 || stats.pendingInputCount > 0);

  bool get isRunning =>
      enabled &&
      (stats.activeTasks > 0 ||
          stats.runningScheduleCount > 0 ||
          (scheduleSummary?.runningCount ?? 0) > 0 ||
          (heartbeatState?.running ?? false));

  factory TaskBotModel.fromJson(Map<String, dynamic> json) {
    final rawActivitySummary = json['activitySummary'];
    final summaryMap = rawActivitySummary is Map
        ? rawActivitySummary.cast<String, dynamic>()
        : null;
    final rawStatsMap = json['stats'] is Map
        ? (json['stats'] as Map).cast<String, dynamic>()
        : null;
    String? pickText(List<Object?> candidates) {
      for (final raw in candidates) {
        final str = raw?.toString().trim();
        if (str != null && str.isNotEmpty) return str;
      }
      return null;
    }

    final resolvedLastActiveAt = pickText([
      json['lastActiveAt'],
      summaryMap?['lastActiveAt'],
    ]);
    final resolvedLastMessageAt = pickText([json['lastMessageAt']]);
    return TaskBotModel(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      tags: normalizeTaskBotTags(json['tags']),
      pendingApprovalCount:
          int.tryParse('${rawStatsMap?['pendingApprovalCount']}') ?? 0,
      runningChatCount:
          int.tryParse('${rawStatsMap?['runningChatCount']}') ?? 0,
      avatar: TaskBotAvatarConfig.fromJson(
        json['avatar'] is Map<String, dynamic>
            ? json['avatar'] as Map<String, dynamic>
            : null,
      ),
      skills: json['skills'] is List
          ? (json['skills'] as List)
                .whereType<Map>()
                .map(
                  (e) => TaskBotSkillBindingModel.fromJson(
                    e.cast<String, dynamic>(),
                  ),
                )
                .where((s) => s.id.isNotEmpty)
                .toList(growable: false)
          : const [],
      groupDispatchPolicy: json['groupDispatchPolicy'] is Map
          ? TaskBotGroupDispatchPolicy.fromJson(json['groupDispatchPolicy'])
          : null,
      enabled: json['enabled'] != false,
      pinned: json['pinned'] is bool ? json['pinned'] as bool : null,
      pinnedAt: json['pinnedAt'] is String ? json['pinnedAt'] as String : null,
      executionMode: json['executionMode']?.toString() ?? 'plan-then-execute',
      permissionMode: json['permissionMode']?.toString(),
      workspacePath: json['workspacePath']?.toString(),
      provider: json['provider']?.toString() ?? 'codex',
      providerConfigId: json['providerConfigId']?.toString(),
      model: json['model']?.toString(),
      reasoningEffort: json['reasoningEffort']?.toString(),
      memoryPolicy: TaskBotMemoryPolicy.fromJson(
        json['memoryPolicy'] is Map<String, dynamic>
            ? json['memoryPolicy'] as Map<String, dynamic>
            : null,
      ),
      personaState: json['personaState'] is Map<String, dynamic>
          ? TaskBotPersonaState.fromJson(
              json['personaState'] as Map<String, dynamic>,
            )
          : null,
      heartbeat: json['heartbeat'] is Map
          ? TaskBotHeartbeatConfig.fromJson(
              (json['heartbeat'] as Map).cast<String, dynamic>(),
            )
          : null,
      heartbeatState: json['heartbeatState'] is Map
          ? TaskBotHeartbeatState.fromJson(
              (json['heartbeatState'] as Map).cast<String, dynamic>(),
            )
          : null,
      scheduleSummary: json['scheduleSummary'] is Map
          ? TaskBotScheduleSummary.fromJson(
              (json['scheduleSummary'] as Map).cast<String, dynamic>(),
            )
          : null,
      stats: TaskBotStats.fromJson(rawStatsMap),
      activeSummary: pickText([
        json['activeSummary'],
        summaryMap?['activeSummary'],
        rawStatsMap?['activeSummary'],
      ]),
      pendingConfirmSummary: pickText([
        json['pendingConfirmSummary'],
        json['pendingQuestion'],
        rawStatsMap?['pendingConfirmSummary'],
        rawStatsMap?['pendingQuestion'],
      ]),
      lastMessagePreview: pickText([json['lastMessagePreview']]),
      lastMessageRole: pickText([json['lastMessageRole']]),
      lastMessageAt: resolvedLastMessageAt,
      lastActiveAt: resolvedLastActiveAt ?? resolvedLastMessageAt,
      createdAt: json['createdAt']?.toString() ?? '',
      updatedAt: json['updatedAt']?.toString(),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'description': description,
    if (tags.isNotEmpty) 'tags': tags,
    'avatar': avatar.toJson(),
    if (skills.isNotEmpty) 'skills': skills.map((e) => e.toJson()).toList(),
    if (groupDispatchPolicy != null)
      'groupDispatchPolicy': groupDispatchPolicy!.toJson(),
    'enabled': enabled,
    if (pinned != null) 'pinned': pinned,
    if (pinnedAt != null) 'pinnedAt': pinnedAt,
    'executionMode': executionMode,
    if (permissionMode != null) 'permissionMode': permissionMode,
    if (workspacePath != null) 'workspacePath': workspacePath,
    'provider': provider,
    if (providerConfigId != null) 'providerConfigId': providerConfigId,
    if (model != null) 'model': model,
    if (reasoningEffort != null) 'reasoningEffort': reasoningEffort,
    'memoryPolicy': memoryPolicy.toJson(),
    if (personaState != null) 'personaState': personaState!.toJson(),
    if (heartbeat != null) 'heartbeat': heartbeat!.toJson(),
    if (scheduleSummary != null) 'scheduleSummary': scheduleSummary!.toJson(),
    'stats': {
      ...stats.toJson(),
      if (pendingApprovalCount > 0)
        'pendingApprovalCount': pendingApprovalCount,
      if (runningChatCount > 0) 'runningChatCount': runningChatCount,
    },
    if (activeSummary != null) 'activeSummary': activeSummary,
    if (pendingConfirmSummary != null)
      'pendingConfirmSummary': pendingConfirmSummary,
    if (lastMessagePreview != null) 'lastMessagePreview': lastMessagePreview,
    if (lastMessageRole != null) 'lastMessageRole': lastMessageRole,
    if (lastMessageAt != null) 'lastMessageAt': lastMessageAt,
    if (lastActiveAt != null) 'lastActiveAt': lastActiveAt,
    if (createdAt.isNotEmpty) 'createdAt': createdAt,
    if (updatedAt != null) 'updatedAt': updatedAt,
  };

  TaskBotModel copyWith({
    bool? pinned,
    String? pinnedAt,
    bool clearPinnedAt = false,
    List<String>? tags,
    TaskBotStats? stats,
    int? runningChatCount,
    TaskBotScheduleSummary? scheduleSummary,
    TaskBotHeartbeatState? heartbeatState,
    String? activeSummary,
    bool clearActiveSummary = false,
    String? pendingConfirmSummary,
    bool clearPendingConfirmSummary = false,
    String? lastMessagePreview,
    String? lastMessageRole,
    String? lastMessageAt,
    String? lastActiveAt,
    bool clearLastMessage = false,
    String? createdAt,
    String? updatedAt,
  }) {
    return TaskBotModel(
      id: id,
      name: name,
      description: description,
      tags: tags ?? this.tags,
      pendingApprovalCount: pendingApprovalCount,
      runningChatCount: runningChatCount ?? this.runningChatCount,
      avatar: avatar,
      skills: skills,
      groupDispatchPolicy: groupDispatchPolicy,
      enabled: enabled,
      pinned: pinned ?? this.pinned,
      pinnedAt: clearPinnedAt ? null : pinnedAt ?? this.pinnedAt,
      executionMode: executionMode,
      permissionMode: permissionMode,
      workspacePath: workspacePath,
      provider: provider,
      providerConfigId: providerConfigId,
      model: model,
      reasoningEffort: reasoningEffort,
      memoryPolicy: memoryPolicy,
      personaState: personaState,
      heartbeat: heartbeat,
      heartbeatState: heartbeatState ?? this.heartbeatState,
      scheduleSummary: scheduleSummary ?? this.scheduleSummary,
      stats: stats ?? this.stats,
      activeSummary: clearActiveSummary
          ? null
          : (activeSummary ?? this.activeSummary),
      pendingConfirmSummary: clearPendingConfirmSummary
          ? null
          : (pendingConfirmSummary ?? this.pendingConfirmSummary),
      lastMessagePreview: clearLastMessage
          ? null
          : lastMessagePreview ?? this.lastMessagePreview,
      lastMessageRole: clearLastMessage
          ? null
          : lastMessageRole ?? this.lastMessageRole,
      lastMessageAt: clearLastMessage
          ? null
          : lastMessageAt ?? this.lastMessageAt,
      lastActiveAt: lastActiveAt ?? this.lastActiveAt,
      createdAt: createdAt ?? this.createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }
}

int _parseIsoMillis(String? raw) {
  if (raw == null || raw.trim().isEmpty) return 0;
  return DateTime.tryParse(raw.trim())?.millisecondsSinceEpoch ?? 0;
}

/// 群聊、巡检和配置写入均不能改变私聊顺序。
int taskBotConsoleSortScoreMs(TaskBotModel bot) {
  final ms = _parseIsoMillis(bot.lastMessageAt);
  return ms > 0 ? ms : 0;
}

/// 智能体详情页向侧栏/列表回传的轻量乐观状态快照。
class TaskBotInteractionSnapshot {
  const TaskBotInteractionSnapshot({
    required this.interactedAt,
    this.touchedPrivateChat = false,
    this.clearedPrivateChat = false,
    this.lastMessagePreview,
    this.lastMessageRole,
    this.activeTasks,
    this.runningChatCount,
    this.heartbeatState,
    this.scheduleSummary,
    this.awaitingConfirmation,
    this.pendingInputCount,
    this.activeSummary,
    this.clearActiveSummary = false,
  });

  final DateTime interactedAt;
  final bool touchedPrivateChat;
  final bool clearedPrivateChat;

  TaskBotModel applyTo(TaskBotModel item) {
    return item.copyWith(
      runningChatCount: runningChatCount,
      heartbeatState: heartbeatState,
      scheduleSummary: scheduleSummary,
      clearLastMessage: clearedPrivateChat,
      lastMessageAt: touchedPrivateChat
          ? interactedAt.toUtc().toIso8601String()
          : null,
      lastMessagePreview: touchedPrivateChat ? lastMessagePreview ?? '' : null,
      lastMessageRole: touchedPrivateChat
          ? lastMessageRole ?? 'assistant'
          : null,
      activeSummary: activeSummary,
      clearActiveSummary: clearActiveSummary,
      stats: item.stats.copyWith(
        activeTasks: activeTasks,
        runningScheduleCount: scheduleSummary?.runningCount,
        awaitingConfirmation: awaitingConfirmation,
        pendingInputCount: pendingInputCount,
      ),
    );
  }

  final String? lastMessagePreview;
  final String? lastMessageRole;
  final int? activeTasks;
  final int? runningChatCount;
  final TaskBotHeartbeatState? heartbeatState;
  final TaskBotScheduleSummary? scheduleSummary;
  final int? awaitingConfirmation;
  final int? pendingInputCount;
  final String? activeSummary;
  final bool clearActiveSummary;
}

/// 置顶、启用、私聊时间、创建时间依次倒序，完全相同保留原序。
List<TaskBotModel> sortTaskBotsLikeConsole(List<TaskBotModel> bots) {
  if (bots.length <= 1) return List.unmodifiable(bots);
  final indexed = bots.asMap().entries.toList(growable: false)
    ..sort((left, right) {
      if (left.value.isPinned != right.value.isPinned) {
        return left.value.isPinned ? -1 : 1;
      }
      if (left.value.isPinned) {
        final order = _parseIsoMillis(
          right.value.pinnedAt,
        ).compareTo(_parseIsoMillis(left.value.pinnedAt));
        if (order != 0) return order;
      }
      if (left.value.enabled != right.value.enabled) {
        return left.value.enabled ? -1 : 1;
      }
      final scoreCompare = taskBotConsoleSortScoreMs(
        right.value,
      ).compareTo(taskBotConsoleSortScoreMs(left.value));
      if (scoreCompare != 0) return scoreCompare;
      final created = _parseIsoMillis(
        right.value.createdAt,
      ).compareTo(_parseIsoMillis(left.value.createdAt));
      return created != 0 ? created : left.key.compareTo(right.key);
    });
  return List.unmodifiable(indexed.map((entry) => entry.value));
}
