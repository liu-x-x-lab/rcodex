import 'input_request.dart';
import 'session_attachment.dart';
import 'session_plan_snapshot.dart';
import 'taskbot.dart';

export 'message_usage.dart';

part 'botgroup_memory.dart';
part 'botgroup_callback.dart';
part 'botgroup_activity_files.dart';

class BotGroupMemberModel {
  const BotGroupMemberModel({
    required this.botId,
    required this.role,
    required this.handle,
    this.focus = '',
    this.name = '',
    this.description = '',
    this.avatar,
    this.skills = const [],
    this.provider,
    this.providerConfigId,
    this.model,
    this.reasoningEffort,
    this.canSteer = false,
    this.available = true,
    this.unavailableReason,
  });

  final String botId;
  final String role;
  final String handle;
  final String focus;
  final String name;
  final String description;
  final TaskBotAvatarConfig? avatar;
  final List<TaskBotSkillBindingModel> skills;
  final String? provider;
  final String? providerConfigId;
  final String? model;
  final String? reasoningEffort;
  final bool canSteer;
  final bool available;
  final String? unavailableReason;

  String get displayName => name.trim().isNotEmpty ? name.trim() : handle;

  Map<String, dynamic> toJson() => {
    'botId': botId,
    'role': role,
    'handle': handle,
    'focus': focus,
    'name': name,
    'description': description,
    if (avatar != null) 'avatar': avatar!.toJson(),
    if (skills.isNotEmpty) 'skills': skills.map((e) => e.toJson()).toList(),
    if (provider != null) 'provider': provider,
    if (providerConfigId != null) 'providerConfigId': providerConfigId,
    if (model != null) 'model': model,
    if (reasoningEffort != null) 'reasoningEffort': reasoningEffort,
    'canSteer': canSteer,
    'available': available,
    if (unavailableReason != null) 'unavailableReason': unavailableReason,
  };

  factory BotGroupMemberModel.fromJson(Map<String, dynamic> json) {
    final rawAvatar = json['avatar'];
    final rawEffort = json['reasoningEffort']?.toString().trim();
    return BotGroupMemberModel(
      botId: json['botId']?.toString() ?? '',
      role: json['role']?.toString() ?? 'specialist',
      handle: json['handle']?.toString() ?? json['botId']?.toString() ?? 'bot',
      focus: json['focus']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      avatar: rawAvatar is Map<String, dynamic>
          ? TaskBotAvatarConfig.fromJson(rawAvatar)
          : null,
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
      provider: json['provider']?.toString(),
      providerConfigId: json['providerConfigId']?.toString(),
      model: json['model']?.toString(),
      reasoningEffort: (rawEffort != null && rawEffort.isNotEmpty)
          ? rawEffort
          : null,
      canSteer: json['canSteer'] == true,
      available: json['available'] != false,
      unavailableReason: json['unavailableReason']?.toString(),
    );
  }
}

class BotGroupOrchestrationModel {
  const BotGroupOrchestrationModel({
    this.autonomousEnabled = true,
    this.maxAutonomousHops = 12,
    this.guidelines,
    this.autoRouteProviderConfigId,
    this.autoRouteModel,
  });

  final bool autonomousEnabled;
  final int maxAutonomousHops;
  final String? guidelines;
  final String? autoRouteProviderConfigId;
  final String? autoRouteModel;

  Map<String, dynamic> toJson() => {
    'autonomousEnabled': autonomousEnabled,
    'maxAutonomousHops': maxAutonomousHops,
    if (guidelines != null) 'guidelines': guidelines,
    if (autoRouteProviderConfigId != null)
      'autoRouteProviderConfigId': autoRouteProviderConfigId,
    if (autoRouteModel != null) 'autoRouteModel': autoRouteModel,
  };

  factory BotGroupOrchestrationModel.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const BotGroupOrchestrationModel();
    return BotGroupOrchestrationModel(
      autonomousEnabled: json['autonomousEnabled'] != false,
      maxAutonomousHops: (json['maxAutonomousHops'] as num?)?.toInt() ?? 12,
      guidelines: json['guidelines']?.toString(),
      autoRouteProviderConfigId: json['autoRouteProviderConfigId']?.toString(),
      autoRouteModel: json['autoRouteModel']?.toString(),
    );
  }
}

enum BotGroupAskUserStatus {
  pending('pending'),
  resolved('resolved'),
  dismissed('dismissed');

  const BotGroupAskUserStatus(this.wireValue);

  final String wireValue;

  static BotGroupAskUserStatus? tryParse(String? raw) {
    final normalized = raw?.trim().toLowerCase();
    return switch (normalized) {
      'pending' => BotGroupAskUserStatus.pending,
      'resolved' => BotGroupAskUserStatus.resolved,
      'dismissed' => BotGroupAskUserStatus.dismissed,
      _ => null,
    };
  }
}

class BotGroupPendingAskItem {
  const BotGroupPendingAskItem({
    this.messageId = '',
    required this.seq,
    this.botId = '',
    this.senderName = '',
    this.question = '',
    this.options = const [],
    this.createdAt = '',
  });

  final String messageId;
  final int seq;
  final String botId;
  final String senderName;
  final String question;
  final List<String> options;
  final String createdAt;

  Map<String, dynamic> toJson() => {
    'messageId': messageId,
    'seq': seq,
    'botId': botId,
    'senderName': senderName,
    'question': question,
    if (options.isNotEmpty) 'options': options,
    if (createdAt.isNotEmpty) 'createdAt': createdAt,
  };

  factory BotGroupPendingAskItem.fromJson(Map<String, dynamic> json) {
    final rawOptions = json['options'];
    final options = rawOptions is List
        ? rawOptions
              .map((e) => e?.toString().trim() ?? '')
              .where((e) => e.isNotEmpty)
              .take(6)
              .toList(growable: false)
        : const <String>[];
    return BotGroupPendingAskItem(
      messageId: json['messageId']?.toString().trim() ?? '',
      seq: (json['seq'] as num?)?.toInt() ?? 0,
      botId: json['botId']?.toString().trim() ?? '',
      senderName: json['senderName']?.toString().trim() ?? '',
      question: json['question']?.toString().trim() ?? '',
      options: options,
      createdAt: json['createdAt']?.toString().trim() ?? '',
    );
  }
}

class BotGroupStatsModel {
  const BotGroupStatsModel({
    this.messageCount = 0,
    this.latestSeq = 0,
    this.lastMessagePreview,
    this.lastMessageSenderName,
    this.lastMessageAt,
    this.activeWorkerCount = 0,
    this.activeWorkerSummary,
    this.pendingApprovalCount = 0,
    this.pendingInputCount = 0,
    this.pendingAsk = false,
    this.pendingAskCount = 0,
    this.pendingAskQuestion,
    this.pendingAsks = const [],
    this.hasPendingAsksField = false,
  });

  final int messageCount;
  final int latestSeq;
  final String? lastMessagePreview;
  final String? lastMessageSenderName;
  final String? lastMessageAt;
  final int activeWorkerCount;
  final String? activeWorkerSummary;
  final int pendingApprovalCount;
  final int pendingInputCount;
  final bool pendingAsk;
  final int pendingAskCount;
  final String? pendingAskQuestion;
  final List<BotGroupPendingAskItem> pendingAsks;
  final bool hasPendingAsksField;

  Map<String, dynamic> toJson() => {
    'messageCount': messageCount,
    'latestSeq': latestSeq,
    if (lastMessagePreview != null) 'lastMessagePreview': lastMessagePreview,
    if (lastMessageSenderName != null)
      'lastMessageSenderName': lastMessageSenderName,
    if (lastMessageAt != null) 'lastMessageAt': lastMessageAt,
    'activeWorkerCount': activeWorkerCount,
    if (activeWorkerSummary != null) 'activeWorkerSummary': activeWorkerSummary,
    if (pendingApprovalCount > 0) 'pendingApprovalCount': pendingApprovalCount,
    if (pendingInputCount > 0) 'pendingInputCount': pendingInputCount,
    if (pendingAsk) 'pendingAsk': pendingAsk,
    if (pendingAskCount > 0) 'pendingAskCount': pendingAskCount,
    if (pendingAskQuestion != null) 'pendingAskQuestion': pendingAskQuestion,
    if (hasPendingAsksField || pendingAsks.isNotEmpty)
      'pendingAsks': pendingAsks.map((e) => e.toJson()).toList(growable: false),
  };

  factory BotGroupStatsModel.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const BotGroupStatsModel();
    final hasPendingAsksField = json['pendingAsks'] is List;
    final parsedPendingAsks = hasPendingAsksField
        ? (json['pendingAsks'] as List)
              .whereType<Map>()
              .map(
                (e) => BotGroupPendingAskItem.fromJson(
                  e.cast<String, dynamic>(),
                ),
              )
              .where((item) => item.seq > 0)
              .toList(growable: false)
        : const <BotGroupPendingAskItem>[];
    final rawAskCount =
        (json['pendingAskCount'] as num?)?.toInt() ??
        (json['pendingAskUserCount'] as num?)?.toInt() ??
        (hasPendingAsksField
            ? parsedPendingAsks.length
            : (json['pendingAsk'] == true ? 1 : 0));
    final fallbackQuestion = parsedPendingAsks.isNotEmpty
        ? parsedPendingAsks.last.question
        : null;
    return BotGroupStatsModel(
      messageCount: (json['messageCount'] as num?)?.toInt() ?? 0,
      latestSeq: (json['latestSeq'] as num?)?.toInt() ?? 0,
      lastMessagePreview: json['lastMessagePreview']?.toString(),
      lastMessageSenderName: json['lastMessageSenderName']?.toString(),
      lastMessageAt: json['lastMessageAt']?.toString(),
      activeWorkerCount: (json['activeWorkerCount'] as num?)?.toInt() ?? 0,
      activeWorkerSummary: json['activeWorkerSummary']?.toString(),
      pendingApprovalCount:
          (json['pendingApprovalCount'] as num?)?.toInt() ?? 0,
      pendingInputCount: (json['pendingInputCount'] as num?)?.toInt() ?? 0,
      pendingAsk:
          json['pendingAsk'] == true ||
          rawAskCount > 0 ||
          parsedPendingAsks.isNotEmpty,
      pendingAskCount: rawAskCount,
      pendingAskQuestion:
          json['pendingAskQuestion']?.toString() ?? fallbackQuestion,
      pendingAsks: parsedPendingAsks,
      hasPendingAsksField: hasPendingAsksField,
    );
  }

  BotGroupStatsModel copyWith({
    bool? pendingAsk,
    int? pendingAskCount,
    String? pendingAskQuestion,
    bool clearPendingAskQuestion = false,
    List<BotGroupPendingAskItem>? pendingAsks,
    bool? hasPendingAsksField,
  }) {
    return BotGroupStatsModel(
      messageCount: messageCount,
      latestSeq: latestSeq,
      lastMessagePreview: lastMessagePreview,
      lastMessageSenderName: lastMessageSenderName,
      lastMessageAt: lastMessageAt,
      activeWorkerCount: activeWorkerCount,
      activeWorkerSummary: activeWorkerSummary,
      pendingApprovalCount: pendingApprovalCount,
      pendingInputCount: pendingInputCount,
      pendingAsk: pendingAsk ?? this.pendingAsk,
      pendingAskCount: pendingAskCount ?? this.pendingAskCount,
      pendingAskQuestion: clearPendingAskQuestion
          ? null
          : (pendingAskQuestion ?? this.pendingAskQuestion),
      pendingAsks: pendingAsks ?? this.pendingAsks,
      hasPendingAsksField: hasPendingAsksField ?? this.hasPendingAsksField,
    );
  }
}

class BotGroupScheduleSummaryModel {
  const BotGroupScheduleSummaryModel({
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

  factory BotGroupScheduleSummaryModel.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const BotGroupScheduleSummaryModel();
    return BotGroupScheduleSummaryModel(
      activeCount: (json['activeCount'] as num?)?.toInt() ?? 0,
      runningCount: (json['runningCount'] as num?)?.toInt() ?? 0,
      nextRunAt: json['nextRunAt']?.toString(),
    );
  }
}

class BotGroupClaimItem {
  const BotGroupClaimItem({
    required this.botId,
    this.handle = '',
    this.name = '',
    this.note = '',
  });

  final String botId;
  final String handle;
  final String name;
  final String note;

  factory BotGroupClaimItem.fromJson(Map<String, dynamic> json) {
    return BotGroupClaimItem(
      botId: json['botId']?.toString().trim() ?? '',
      handle: json['handle']?.toString().trim() ?? '',
      name: json['name']?.toString().trim() ?? '',
      note: json['note']?.toString().trim() ?? '',
    );
  }
}

class BotGroupGlobalSettingsModel {
  const BotGroupGlobalSettingsModel({
    this.autoRouteProviderConfigId,
    this.autoRouteModel,
    this.updatedAt,
  });

  final String? autoRouteProviderConfigId;
  final String? autoRouteModel;
  final String? updatedAt;

  bool get isConfigured =>
      (autoRouteProviderConfigId?.trim().isNotEmpty ?? false);

  factory BotGroupGlobalSettingsModel.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const BotGroupGlobalSettingsModel();
    final providerId = json['autoRouteProviderConfigId']?.toString().trim();
    final model = json['autoRouteModel']?.toString().trim();
    return BotGroupGlobalSettingsModel(
      autoRouteProviderConfigId: (providerId != null && providerId.isNotEmpty)
          ? providerId
          : null,
      autoRouteModel: (model != null && model.isNotEmpty) ? model : null,
      updatedAt: json['updatedAt']?.toString(),
    );
  }
}

class BotGroupHandoffItem {
  const BotGroupHandoffItem({
    this.botId,
    this.handle,
    this.name,
    this.task = '',
  });

  final String? botId;
  final String? handle;
  final String? name;
  final String task;

  factory BotGroupHandoffItem.fromJson(Map<String, dynamic> json) {
    return BotGroupHandoffItem(
      botId: json['botId']?.toString(),
      handle: json['handle']?.toString(),
      name: json['name']?.toString(),
      task: json['task']?.toString().trim() ?? '',
    );
  }
}

class BotGroupModel {
  const BotGroupModel({
    required this.id,
    required this.name,
    this.description = '',
    this.workspacePath,
    this.worktreeMode = 'isolated',
    this.enabled = true,
    this.members = const [],
    this.orchestration = const BotGroupOrchestrationModel(),
    this.stats = const BotGroupStatsModel(),
    this.scheduleSummary,
    this.diversityHint,
    this.createdAt,
    this.updatedAt,
  });

  final String id;
  final String name;
  final String description;
  final String? workspacePath;
  final String worktreeMode;
  final bool enabled;
  final List<BotGroupMemberModel> members;
  final BotGroupOrchestrationModel orchestration;
  final BotGroupStatsModel stats;
  final BotGroupScheduleSummaryModel? scheduleSummary;
  final String? diversityHint;
  final String? createdAt;
  final String? updatedAt;

  factory BotGroupModel.fromJson(Map<String, dynamic> json) {
    final rawMembers = json['members'];
    final rawScheduleSummary = json['scheduleSummary'];
    return BotGroupModel(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      workspacePath: json['workspacePath']?.toString(),
      worktreeMode: json['worktreeMode']?.toString() == 'direct'
          ? 'direct'
          : 'isolated',
      enabled: json['enabled'] != false,
      members: rawMembers is List
          ? rawMembers
                .whereType<Map<String, dynamic>>()
                .map(BotGroupMemberModel.fromJson)
                .toList(growable: false)
          : const [],
      orchestration: BotGroupOrchestrationModel.fromJson(
        json['orchestration'] as Map<String, dynamic>?,
      ),
      stats: BotGroupStatsModel.fromJson(
        json['stats'] as Map<String, dynamic>?,
      ),
      scheduleSummary: rawScheduleSummary is Map<String, dynamic>
          ? BotGroupScheduleSummaryModel.fromJson(rawScheduleSummary)
          : null,
      diversityHint: json['diversityHint']?.toString(),
      createdAt: json['createdAt']?.toString(),
      updatedAt: json['updatedAt']?.toString(),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'description': description,
    if (workspacePath != null) 'workspacePath': workspacePath,
    'enabled': enabled,
    'members': members.map((e) => e.toJson()).toList(),
    'orchestration': orchestration.toJson(),
    'stats': stats.toJson(),
    if (scheduleSummary != null) 'scheduleSummary': scheduleSummary!.toJson(),
    if (diversityHint != null) 'diversityHint': diversityHint,
    if (createdAt != null) 'createdAt': createdAt,
    if (updatedAt != null) 'updatedAt': updatedAt,
  };

  BotGroupModel copyWithStats(BotGroupStatsModel stats) {
    return BotGroupModel(
      id: id,
      name: name,
      description: description,
      workspacePath: workspacePath,
      worktreeMode: worktreeMode,
      enabled: enabled,
      members: members,
      orchestration: orchestration,
      stats: stats,
      scheduleSummary: scheduleSummary,
      diversityHint: diversityHint,
      createdAt: createdAt,
      updatedAt: updatedAt,
    );
  }
}

class BotGroupMessageModel {
  const BotGroupMessageModel({
    required this.seq,
    required this.id,
    required this.groupId,
    required this.senderType,
    this.senderBotId,
    required this.senderName,
    this.senderRole,
    this.senderModel,
    this.senderReasoningEffort,
    this.senderAvatar,
    required this.kind,
    this.mentions = const [],
    this.handoffs = const [],
    this.claims = const [],
    this.attachments = const [],
    this.askUser = false,
    this.askUserQuestion,
    this.askUserOptions = const [],
    this.askUserStatus,
    this.askResolvedBySeq,
    this.askResolvedReply,
    this.askResolvedAt,
    this.askDismissReason,
    this.replyToAskSeq,
    this.replyToAskId,
    this.resolvedAskSeqs = const [],
    this.steeredBotIds = const [],
    this.busyDeferredBotIds = const [],
    this.steerFallbackBotIds = const [],
    this.sourceMessageSeqs,
    this.handoffTerminal,
    this.dispatchedFrom,
    this.metaBotId,
    this.interrupted = false,
    this.forcedInterrupt = false,
    this.metaAction,
    this.liveTurnId,
    this.imageSessionId,
    this.synthesis = false,
    this.usage,
    this.memoryTrace,
    this.memoryCapture,
    this.plan,
    required this.content,
    this.createdAt,
  });

  final int seq;
  final String id;
  final String groupId;
  final String senderType;
  final String? senderBotId;
  final String senderName;
  final String? senderRole;
  final String? senderModel;
  final String? senderReasoningEffort;
  final TaskBotAvatarConfig? senderAvatar;
  final String kind;
  final List<String> mentions;
  final List<BotGroupHandoffItem> handoffs;
  final List<BotGroupClaimItem> claims;
  final List<SessionAttachmentModel> attachments;
  final bool askUser;
  final String? askUserQuestion;
  final List<String> askUserOptions;
  final BotGroupAskUserStatus? askUserStatus;
  final int? askResolvedBySeq;
  final String? askResolvedReply;
  final String? askResolvedAt;
  final String? askDismissReason;
  final int? replyToAskSeq;
  final String? replyToAskId;
  final List<int> resolvedAskSeqs;
  final List<String> steeredBotIds;
  final List<String> busyDeferredBotIds;
  final List<String> steerFallbackBotIds;

  /// 若非 null，表示后端精确标记了本条回复对应的派发消息序号列表。
  final List<int>? sourceMessageSeqs;
  final String? handoffTerminal;
  // 系统代发的终态事件没有 senderBotId，目标成员由 meta.botId 指定。
  final BotGroupDispatchedFromMeta? dispatchedFrom;
  final String? metaBotId;
  final bool interrupted;
  final bool forcedInterrupt;
  final String? metaAction;
  final String? liveTurnId;
  final String? imageSessionId;
  final bool synthesis;
  final BotGroupMessageUsageModel? usage;
  final BotGroupMemoryTraceModel? memoryTrace;
  final BotGroupMemoryCaptureModel? memoryCapture;
  final SessionPlanSnapshotModel? plan;
  final String content;
  final String? createdAt;

  static List<String> _parseStringList(dynamic raw) {
    if (raw is! List) return const [];
    return raw
        .map((e) => e?.toString().trim() ?? '')
        .where((e) => e.isNotEmpty)
        .toList(growable: false);
  }

  static List<int>? _parseSeqList(dynamic raw) {
    if (raw is! List) return null;
    return raw
        .map((e) => e is num ? e.toInt() : int.tryParse(e?.toString() ?? ''))
        .whereType<int>()
        .toList(growable: false);
  }

  static String? _trimOrNull(dynamic raw) {
    final text = raw?.toString().trim();
    return text != null && text.isNotEmpty ? text : null;
  }

  BotGroupMessageModel copyWithAskSettlement({
    required BotGroupAskUserStatus askUserStatus,
    int? askResolvedBySeq,
    String? askResolvedReply,
    String? askResolvedAt,
    String? askDismissReason,
  }) {
    return BotGroupMessageModel(
      seq: seq,
      id: id,
      groupId: groupId,
      senderType: senderType,
      senderBotId: senderBotId,
      senderName: senderName,
      senderRole: senderRole,
      senderModel: senderModel,
      senderReasoningEffort: senderReasoningEffort,
      senderAvatar: senderAvatar,
      kind: kind,
      mentions: mentions,
      handoffs: handoffs,
      claims: claims,
      attachments: attachments,
      askUser: askUser,
      askUserQuestion: askUserQuestion,
      askUserOptions: askUserOptions,
      askUserStatus: askUserStatus,
      askResolvedBySeq: askResolvedBySeq ?? this.askResolvedBySeq,
      askResolvedReply: askResolvedReply ?? this.askResolvedReply,
      askResolvedAt: askResolvedAt ?? this.askResolvedAt,
      askDismissReason: askDismissReason ?? this.askDismissReason,
      replyToAskSeq: replyToAskSeq,
      replyToAskId: replyToAskId,
      resolvedAskSeqs: resolvedAskSeqs,
      steeredBotIds: steeredBotIds,
      busyDeferredBotIds: busyDeferredBotIds,
      steerFallbackBotIds: steerFallbackBotIds,
      sourceMessageSeqs: sourceMessageSeqs,
      handoffTerminal: handoffTerminal,
      dispatchedFrom: dispatchedFrom,
      metaBotId: metaBotId,
      interrupted: interrupted,
      forcedInterrupt: forcedInterrupt,
      metaAction: metaAction,
      liveTurnId: liveTurnId,
      imageSessionId: imageSessionId,
      synthesis: synthesis,
      usage: usage,
      memoryTrace: memoryTrace,
      memoryCapture: memoryCapture,
      plan: plan,
      content: content,
      createdAt: createdAt,
    );
  }

  factory BotGroupMessageModel.fromJson(Map<String, dynamic> json) {
    final rawMentions = json['mentions'];
    final rawAvatar = json['senderAvatar'];
    final rawMeta = json['meta'];
    final meta = rawMeta is Map ? rawMeta : null;
    final sessionId = meta?['sessionId'];
    final rawHandoffs = meta?['handoffs'];
    final rawClaims = meta?['claims'];
    final rawAttachments = json['attachments'];
    final askUser = meta?['askUser'] == true;
    final rawAskQuestion = meta?['askUserQuestion']?.toString().trim();
    final synthesis = meta?['synthesis'] == true;
    final rawAction = meta?['action']?.toString().trim();
    final terminal = meta?['handoffTerminal']?.toString().trim();
    final botId = meta?['botId']?.toString().trim();
    final rawEffort = json['senderReasoningEffort']?.toString().trim();
    return BotGroupMessageModel(
      liveTurnId: _trimOrNull(meta?['liveTurnId']),
      imageSessionId: json['senderType'] == 'bot' && sessionId is String
          ? sessionId
          : null,
      seq: (json['seq'] as num?)?.toInt() ?? 0,
      id: json['id']?.toString() ?? '',
      groupId: json['groupId']?.toString() ?? '',
      senderType: json['senderType']?.toString() ?? 'system',
      senderBotId: json['senderBotId']?.toString(),
      senderName: json['senderName']?.toString() ?? '',
      senderRole: json['senderRole']?.toString(),
      senderModel: json['senderModel']?.toString(),
      senderReasoningEffort: (rawEffort != null && rawEffort.isNotEmpty)
          ? rawEffort
          : null,
      senderAvatar: rawAvatar is Map<String, dynamic>
          ? TaskBotAvatarConfig.fromJson(rawAvatar)
          : null,
      kind: json['kind']?.toString() ?? 'chat',
      mentions: rawMentions is List
          ? rawMentions.map((e) => e.toString()).toList(growable: false)
          : const [],
      handoffs: rawHandoffs is List
          ? rawHandoffs
                .whereType<Map>()
                .map(
                  (e) =>
                      BotGroupHandoffItem.fromJson(e.cast<String, dynamic>()),
                )
                .take(3)
                .toList(growable: false)
          : const [],
      claims: rawClaims is List
          ? rawClaims
                .whereType<Map>()
                .map(
                  (e) => BotGroupClaimItem.fromJson(e.cast<String, dynamic>()),
                )
                .where((item) => item.botId.isNotEmpty)
                .take(3)
                .toList(growable: false)
          : const [],
      attachments: rawAttachments is List
          ? rawAttachments
                .whereType<Map>()
                .map(
                  (e) => SessionAttachmentModel.fromJson(
                    e.cast<String, dynamic>(),
                  ),
                )
                .toList(growable: false)
          : const [],
      askUser: askUser,
      askUserQuestion: (rawAskQuestion != null && rawAskQuestion.isNotEmpty)
          ? rawAskQuestion
          : null,
      askUserOptions: _parseStringList(meta?['askUserOptions']),
      askUserStatus: BotGroupAskUserStatus.tryParse(
        meta?['askUserStatus']?.toString(),
      ),
      askResolvedBySeq: (meta?['askResolvedBySeq'] as num?)?.toInt(),
      askResolvedReply: _trimOrNull(meta?['askResolvedReply']),
      askResolvedAt: _trimOrNull(meta?['askResolvedAt']),
      askDismissReason: _trimOrNull(meta?['askDismissReason']),
      replyToAskSeq: (meta?['replyToAskSeq'] as num?)?.toInt(),
      replyToAskId: _trimOrNull(meta?['replyToAskId']),
      resolvedAskSeqs: _parseSeqList(meta?['resolvedAskSeqs']) ?? const [],
      steeredBotIds: _parseStringList(meta?['steeredBotIds']),
      busyDeferredBotIds: _parseStringList(meta?['busyDeferredBotIds']),
      steerFallbackBotIds: _parseStringList(meta?['steerFallbackBotIds']),
      sourceMessageSeqs: _parseSeqList(meta?['sourceMessageSeqs']),
      forcedInterrupt: meta?['forcedInterrupt'] == true,
      interrupted: meta?['interrupted'] == true,
      handoffTerminal: terminal != null && terminal.isNotEmpty
          ? terminal
          : null,
      dispatchedFrom: meta?['dispatchedFrom'] is Map
          ? BotGroupDispatchedFromMeta.fromJson(meta!['dispatchedFrom'])
          : null,
      metaBotId: botId != null && botId.isNotEmpty ? botId : null,
      metaAction: (rawAction != null && rawAction.isNotEmpty)
          ? rawAction
          : null,
      synthesis: synthesis,
      usage: BotGroupMessageUsageModel.tryParse(meta?['usage']),
      memoryTrace: BotGroupMemoryTraceModel.tryParse(
        json['memoryTrace'] ?? meta?['memoryTrace'],
      ),
      memoryCapture: BotGroupMemoryCaptureModel.tryParse(
        json['memoryCapture'] ?? meta?['memoryCapture'],
      ),
      plan: SessionPlanSnapshotModel.tryParse(meta?['plan'] ?? json['plan']),
      content: json['content']?.toString() ?? '',
      createdAt: json['createdAt']?.toString(),
    );
  }
}

/// 记忆召回条目摘要（自动注入上下文的历史记忆）。
