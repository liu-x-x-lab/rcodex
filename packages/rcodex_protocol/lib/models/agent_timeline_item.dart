import 'session_change.dart';

/// Gateway Agent Timeline item model.
/// Maps to the JSON returned by GET /sessions/:id/timeline.
class AgentTimelineItem {
  const AgentTimelineItem({
    required this.itemId,
    required this.sessionId,
    required this.kind,
    required this.createdAt,
    this.turnId,
    this.callId,
    this.agentLaunch = false,
    this.text,
    this.textContentRef,
    this.textTruncated = false,
    this.status,
    this.level,
    this.name,
    this.title,
    this.message,
    this.summary,
    this.trigger,
    this.detail,
    this.entries = const [],
    this.error,
    this.permissionDenied,
    this.elapsedSeconds,
    this.updatedAt,
    this.firstSequence = 0,
    this.lastSequence = 0,
  });

  final String itemId;
  final String sessionId;
  final String kind;
  final String createdAt;
  final String? turnId;
  final String? callId;
  final bool agentLaunch;
  final String? text;
  final String? textContentRef;
  final bool textTruncated;
  final String? status;
  final String? level;
  final String? name;
  final String? title;
  final String? message;
  final String? summary;
  final String? trigger;
  final Map<String, dynamic>? detail;
  final List<Map<String, dynamic>> entries;

  /// 工具调用失败或被取消时的原因。
  final String? error;

  /// 仅服务端明确拒绝授权时存在，普通失败不推断为权限问题。
  final Map<String, dynamic>? permissionDenied;

  /// 工具已运行的秒数，仅在运行中的进度更新里出现。
  final int? elapsedSeconds;
  final String? updatedAt;
  final int firstSequence;
  final int lastSequence;

  factory AgentTimelineItem.fromJson(Map<String, dynamic> json) {
    final refs = json['contentRefs'];
    final reference = (refs is Map ? refs['text'] : null) ?? json['content'];
    final id = reference is Map ? reference['contentRef'] : null;
    final textContentRef = id is String && id.isNotEmpty ? id : null;
    return AgentTimelineItem(
      itemId: json['itemId']?.toString() ?? '',
      sessionId: json['sessionId']?.toString() ?? '',
      kind: json['kind']?.toString() ?? '',
      createdAt: json['createdAt']?.toString() ?? '',
      turnId: json['turnId']?.toString(),
      callId:
          json['callId'] is String &&
              (json['callId'] as String).trim().isNotEmpty
          ? (json['callId'] as String).trim()
          : null,
      agentLaunch: json['agentLaunch'] == true,
      text: json['text']?.toString(),
      textContentRef: textContentRef,
      textTruncated: json['textTruncated'] == true || textContentRef != null,
      status: json['status']?.toString(),
      level: json['level'] is String ? json['level'] as String : null,
      name: json['name']?.toString(),
      title: json['title']?.toString(),
      message: json['message']?.toString(),
      summary: json['summary']?.toString(),
      trigger: json['trigger']?.toString(),
      detail: json['detail'] is Map
          ? Map<String, dynamic>.from(json['detail'] as Map)
          : null,
      entries: (json['entries'] as List? ?? const [])
          .whereType<Map>()
          .map((entry) => entry.cast<String, dynamic>())
          .toList(growable: false),
      error: json['error']?.toString(),
      permissionDenied: json['permissionDenied'] is Map
          ? Map<String, dynamic>.from(json['permissionDenied'] as Map)
          : null,
      elapsedSeconds: (json['elapsedSeconds'] as num?)?.toInt(),
      updatedAt: json['updatedAt']?.toString(),
      firstSequence: (json['firstSequence'] as num?)?.toInt() ?? 0,
      lastSequence: (json['lastSequence'] as num?)?.toInt() ?? 0,
    );
  }
}

class AgentTimelinePage {
  const AgentTimelinePage({
    required this.items,
    this.hasMore = false,
    this.nextCursor,
    this.snapshotSequence = 0,
    this.latestSequence = 0,
    this.turnFileCounts = const {},
    this.turnFileChanges = const {},
  });

  final List<AgentTimelineItem> items;
  final bool hasMore;
  final String? nextCursor;
  final int snapshotSequence;
  final int latestSequence;
  final Map<String, int> turnFileCounts;
  final Map<String, SessionTurnFileChangesModel> turnFileChanges;

  factory AgentTimelinePage.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'] as List? ?? const [];
    final turnFileCounts = <String, int>{};
    final rawTurnFileCounts = json['turnFileCounts'];
    if (rawTurnFileCounts is Map) {
      for (final entry in rawTurnFileCounts.entries) {
        final turnId = entry.key.toString().trim();
        final count = _timelineIntValue(entry.value);
        if (turnId.isNotEmpty && count >= 0) {
          turnFileCounts[turnId] = count;
        }
      }
    }
    final turnFileChanges = <String, SessionTurnFileChangesModel>{};
    final rawTurnFileChanges = json['turnFileChanges'];
    if (rawTurnFileChanges is Map) {
      for (final entry in rawTurnFileChanges.entries) {
        final turnId = entry.key.toString().trim();
        final value = entry.value;
        if (turnId.isEmpty || value is! Map) {
          continue;
        }
        turnFileChanges[turnId] = SessionTurnFileChangesModel.fromJson(
          value.cast<String, dynamic>(),
        );
      }
    }
    return AgentTimelinePage(
      items: rawItems
          .whereType<Map<String, dynamic>>()
          .map(AgentTimelineItem.fromJson)
          .where((item) => item.itemId.isNotEmpty)
          .toList(),
      hasMore: json['hasMore'] == true,
      nextCursor: json['nextCursor']?.toString(),
      snapshotSequence: (json['snapshotSequence'] as num?)?.toInt() ?? 0,
      // WebSocket 推送使用 sequence，HTTP 分页使用 latestSequence。
      latestSequence:
          (json['latestSequence'] as num?)?.toInt() ??
          (json['sequence'] as num?)?.toInt() ??
          0,
      turnFileCounts: Map.unmodifiable(turnFileCounts),
      turnFileChanges: Map.unmodifiable(turnFileChanges),
    );
  }

  static const empty = AgentTimelinePage(items: []);
}

int _timelineIntValue(Object? value) {
  if (value is int) {
    return value;
  }
  if (value is num) {
    return value.round();
  }
  return int.tryParse(value?.toString() ?? '') ?? -1;
}
