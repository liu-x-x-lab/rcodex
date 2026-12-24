part of 'botgroup.dart';

class BotGroupMemoryRecallEntryModel {
  const BotGroupMemoryRecallEntryModel({
    this.id,
    required this.uri,
    required this.title,
    required this.scope,
    required this.status,
    this.pinned = false,
    this.abstractText = '',
    this.staleReason,
  });

  final String? id;
  final String uri;
  final String title;
  final String scope;
  final String status;
  final bool pinned;
  final String abstractText;
  final String? staleReason;

  factory BotGroupMemoryRecallEntryModel.fromJson(Map<String, dynamic> json) {
    final rawId = json['id']?.toString().trim();
    final rawStale = json['staleReason']?.toString().trim();
    return BotGroupMemoryRecallEntryModel(
      id: (rawId != null && rawId.isNotEmpty) ? rawId : null,
      uri: json['uri']?.toString() ?? '',
      title: json['title']?.toString() ?? '',
      scope: json['scope']?.toString() ?? 'project',
      status: json['status']?.toString() ?? 'active',
      pinned: json['pinned'] == true,
      abstractText: json['abstract']?.toString() ?? '',
      staleReason: (rawStale != null && rawStale.isNotEmpty) ? rawStale : null,
    );
  }
}

/// 助手在群聊回合中主动调用记忆 MCP 工具的记录。
class BotGroupMemoryToolCallModel {
  const BotGroupMemoryToolCallModel({
    required this.tool,
    this.query,
    this.uri,
    this.title,
    this.summary,
    this.scope,
    this.count,
    this.status,
    this.ok,
    this.durationMs,
    this.error,
    this.at,
  });

  final String tool;
  final String? query;
  final String? uri;
  final String? title;
  final String? summary;
  final String? scope;
  final int? count;
  final String? status;
  final bool? ok;
  final int? durationMs;
  final String? error;
  final String? at;

  bool get isForbidden => status == 'forbidden';
  bool get isError => status == 'error' || ok == false;

  String get targetLabel {
    for (final candidate in <String?>[query, title, uri, summary]) {
      final trimmed = candidate?.trim();
      if (trimmed != null && trimmed.isNotEmpty) return trimmed;
    }
    return '';
  }

  static BotGroupMemoryToolCallModel? tryParse(dynamic raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final tool = json['tool']?.toString().trim() ?? '';
    if (tool.isEmpty) return null;
    final rawCount = json['hitCount'] ?? json['count'];
    final rawDuration = json['latencyMs'] ?? json['durationMs'];
    return BotGroupMemoryToolCallModel(
      tool: tool,
      query: json['query']?.toString(),
      uri: json['uri']?.toString(),
      title: json['title']?.toString(),
      summary: json['summary']?.toString(),
      scope: json['scope']?.toString(),
      count: rawCount is num ? rawCount.toInt() : int.tryParse('$rawCount'),
      status: json['status']?.toString(),
      ok: json['ok'] is bool ? json['ok'] as bool : null,
      durationMs: rawDuration is num
          ? rawDuration.toInt()
          : int.tryParse('$rawDuration'),
      error: json['error']?.toString(),
      at: json['at']?.toString(),
    );
  }
}

/// 群聊消息携带的记忆召回与主动调用追踪元数据。
class BotGroupMemoryTraceModel {
  const BotGroupMemoryTraceModel({
    required this.mode,
    this.repoMapIncluded = false,
    this.repoMapCommit,
    this.estimatedTokens = 0,
    this.latencyMs = 0,
    this.recalledEntries = const [],
    this.toolCalls = const [],
  });

  final String mode;
  final bool repoMapIncluded;
  final String? repoMapCommit;
  final int estimatedTokens;
  final int latencyMs;
  final List<BotGroupMemoryRecallEntryModel> recalledEntries;
  final List<BotGroupMemoryToolCallModel> toolCalls;

  bool get hasActivity =>
      recalledEntries.isNotEmpty || repoMapIncluded || toolCalls.isNotEmpty;

  static BotGroupMemoryTraceModel? tryParse(dynamic raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final rawEntries = json['recalledEntries'];
    final rawTools = json['toolCalls'];
    final entries = rawEntries is List
        ? rawEntries
              .whereType<Map>()
              .map(
                (e) => BotGroupMemoryRecallEntryModel.fromJson(
                  e.cast<String, dynamic>(),
                ),
              )
              .toList(growable: false)
        : const <BotGroupMemoryRecallEntryModel>[];
    final toolCalls = rawTools is List
        ? rawTools
              .map(BotGroupMemoryToolCallModel.tryParse)
              .whereType<BotGroupMemoryToolCallModel>()
              .toList(growable: false)
        : const <BotGroupMemoryToolCallModel>[];
    return BotGroupMemoryTraceModel(
      mode: json['mode']?.toString() ?? 'openviking',
      repoMapIncluded: json['repoMapIncluded'] == true,
      repoMapCommit: json['repoMapCommit']?.toString(),
      estimatedTokens: (json['estimatedTokens'] as num?)?.toInt() ?? 0,
      latencyMs: (json['latencyMs'] as num?)?.toInt() ?? 0,
      recalledEntries: entries,
      toolCalls: toolCalls,
    );
  }
}

/// 单条回合沉淀记忆摘要。
class BotGroupMemoryCapturedEntryModel {
  const BotGroupMemoryCapturedEntryModel({
    required this.id,
    required this.uri,
    this.version = 1,
    required this.title,
    required this.scope,
    this.abstractText = '',
    this.relatedPathsCount = 0,
    this.pinned = false,
  });

  final String id;
  final String uri;
  final int version;
  final String title;
  final String scope;
  final String abstractText;
  final int relatedPathsCount;
  final bool pinned;

  factory BotGroupMemoryCapturedEntryModel.fromJson(Map<String, dynamic> json) {
    return BotGroupMemoryCapturedEntryModel(
      id: json['id']?.toString() ?? '',
      uri: json['uri']?.toString() ?? '',
      version: (json['version'] as num?)?.toInt() ?? 1,
      title: json['title']?.toString() ?? '',
      scope: json['scope']?.toString() ?? 'project',
      abstractText: json['abstract']?.toString() ?? '',
      relatedPathsCount: (json['relatedPathsCount'] as num?)?.toInt() ?? 0,
      pinned: json['pinned'] == true,
    );
  }
}

/// 本轮触发的待审规范/宪法提案摘要。
class BotGroupMemoryPendingProposalModel {
  const BotGroupMemoryPendingProposalModel({
    required this.id,
    required this.targetType,
    required this.title,
  });

  final String id;
  final String targetType;
  final String title;

  factory BotGroupMemoryPendingProposalModel.fromJson(
    Map<String, dynamic> json,
  ) {
    return BotGroupMemoryPendingProposalModel(
      id: json['id']?.toString() ?? '',
      targetType: json['targetType']?.toString() ?? 'constitution',
      title: json['title']?.toString() ?? '',
    );
  }
}

/// 群聊单回合自动沉淀与提案元数据（对应 memory.turn_captured）。
class BotGroupMemoryCaptureModel {
  const BotGroupMemoryCaptureModel({
    this.turnId = '',
    this.capturedEntries = const [],
    this.pendingProposals = const [],
    this.redactedSecretCount = 0,
    this.at,
  });

  final String turnId;
  final List<BotGroupMemoryCapturedEntryModel> capturedEntries;
  final List<BotGroupMemoryPendingProposalModel> pendingProposals;
  final int redactedSecretCount;
  final String? at;

  bool get hasActivity =>
      capturedEntries.isNotEmpty || pendingProposals.isNotEmpty;

  static BotGroupMemoryCaptureModel? tryParse(dynamic raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final rawEntries = json['capturedEntries'];
    final rawProposals = json['pendingProposals'];
    final entries = rawEntries is List
        ? rawEntries
              .whereType<Map>()
              .map(
                (e) => BotGroupMemoryCapturedEntryModel.fromJson(
                  e.cast<String, dynamic>(),
                ),
              )
              .toList(growable: false)
        : const <BotGroupMemoryCapturedEntryModel>[];
    final proposals = rawProposals is List
        ? rawProposals
              .whereType<Map>()
              .map(
                (e) => BotGroupMemoryPendingProposalModel.fromJson(
                  e.cast<String, dynamic>(),
                ),
              )
              .toList(growable: false)
        : const <BotGroupMemoryPendingProposalModel>[];
    return BotGroupMemoryCaptureModel(
      turnId: json['turnId']?.toString() ?? '',
      capturedEntries: entries,
      pendingProposals: proposals,
      redactedSecretCount: (json['redactedSecretCount'] as num?)?.toInt() ?? 0,
      at: json['at']?.toString(),
    );
  }
}
