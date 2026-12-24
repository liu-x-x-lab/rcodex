import 'agent_timeline_item.dart';
import 'gateway_event.dart';

class SessionPlanStepModel {
  const SessionPlanStepModel({required this.step, required this.status});

  static const String pending = 'pending';
  static const String inProgress = 'inProgress';
  static const String completed = 'completed';

  final String step;
  final String status;

  bool get isPending => status == pending;
  bool get isInProgress => status == inProgress;
  bool get isCompleted => status == completed;

  factory SessionPlanStepModel.fromJson(Map<String, dynamic> json) {
    final step =
        (json['step'] ?? json['title'] ?? json['content'] ?? json['text'])
            ?.toString()
            .trim() ??
        '';
    return SessionPlanStepModel(
      step: step,
      status: _normalizeStatus(json['status']),
    );
  }

  static String _normalizeStatus(Object? value) {
    final normalized = value?.toString().trim().toLowerCase() ?? '';
    switch (normalized) {
      case 'completed':
      case 'complete':
      case 'done':
      case 'skipped':
        return completed;
      case 'inprogress':
      case 'in_progress':
      case 'in-progress':
      case 'running':
        return inProgress;
      default:
        return pending;
    }
  }
}

class SessionPlanSnapshotModel {
  const SessionPlanSnapshotModel({
    required this.sessionId,
    required this.threadId,
    required this.turnId,
    required this.steps,
    required this.updatedAt,
    this.explanation,
    this.interrupted = false,
  });

  final String sessionId;
  final String threadId;
  final String turnId;
  final String? explanation;
  final List<SessionPlanStepModel> steps;
  final String updatedAt;
  final bool interrupted;

  bool get isEmpty => steps.isEmpty;
  bool get isCompleted => steps.isNotEmpty && !hasUnfinishedSteps;
  int get totalCount => steps.length;
  int get completedCount => steps.where((item) => item.isCompleted).length;
  bool get hasUnfinishedSteps => steps.any((item) => !item.isCompleted);

  SessionPlanStepModel? get activeStep {
    for (final step in steps) {
      if (step.isInProgress) {
        return step;
      }
    }
    for (final step in steps) {
      if (step.isPending) {
        return step;
      }
    }
    return steps.isEmpty ? null : steps.last;
  }

  factory SessionPlanSnapshotModel.fromJsonObject(
    Map<String, dynamic> json, {
    required String updatedAt,
  }) {
    final rawSteps = json['steps'] is List
        ? json['steps'] as List
        : json['plan'] is List
        ? json['plan'] as List
        : const [];
    final steps = rawSteps
        .whereType<Map>()
        .map(
          (item) => SessionPlanStepModel.fromJson(
            Map<String, dynamic>.from(item),
          ),
        )
        .where((item) => item.step.isNotEmpty)
        .toList(growable: false);
    final interrupted = json['interrupted'] == true;
    final resolvedUpdatedAt =
        _normalizeOptionalText(json['updatedAt']) ?? updatedAt;

    return SessionPlanSnapshotModel(
      sessionId: json['sessionId']?.toString() ?? '',
      threadId: json['threadId']?.toString() ?? '',
      turnId: json['turnId']?.toString() ?? '',
      explanation: _normalizeOptionalText(json['explanation']),
      // 已中断快照保留原始各步状态，避免将进行中步骤错误改写或高亮成运行态。
      steps: interrupted ? steps : _alignSteps(steps),
      updatedAt: resolvedUpdatedAt,
      interrupted: interrupted,
    );
  }

  /// 通用容错解析（用于 TaskBot 与 BotGroup 消息/实时态挂载的 plan 对象）。
  static SessionPlanSnapshotModel? tryParse(
    Object? raw, {
    String fallbackUpdatedAt = '',
  }) {
    if (raw is! Map) {
      return null;
    }
    final snapshot = SessionPlanSnapshotModel.fromJsonObject(
      Map<String, dynamic>.from(raw),
      updatedAt: fallbackUpdatedAt,
    );
    return snapshot.isEmpty ? null : snapshot;
  }

  String get canonicalKey {
    final normalizedTurn = turnId.trim();
    if (normalizedTurn.isNotEmpty) {
      return normalizedTurn;
    }
    final normalizedSession = sessionId.trim();
    if (normalizedSession.isNotEmpty) {
      return normalizedSession;
    }
    return 'session';
  }

  SessionPlanSnapshotModel latest(SessionPlanSnapshotModel incoming) {
    final currentAt = DateTime.tryParse(updatedAt);
    final incomingAt = DateTime.tryParse(incoming.updatedAt);
    if (currentAt != null && incomingAt != null) {
      if (incomingAt.isAfter(currentAt)) return incoming;
      if (incomingAt.isBefore(currentAt)) return this;
    }
    if (isCompleted && !incoming.isCompleted) return this;
    if (incoming.completedCount < completedCount &&
        incoming.totalCount == totalCount) {
      return this;
    }
    return incoming;
  }

  static SessionPlanSnapshotModel? fromEvent(GatewayEvent event) {
    final payload = event.payload;
    if (payload == null) {
      return null;
    }
    if (event.type == 'session-plan-updated') {
      final snapshot = SessionPlanSnapshotModel.fromJsonObject(
        payload,
        updatedAt: event.timestamp,
      );
      return snapshot.isEmpty ? null : snapshot;
    }
    if (event.type == 'session-output' &&
        payload['eventType'] == 'turn/plan/updated') {
      final jsonPayload = payload['jsonPayload'];
      if (jsonPayload is! Map) {
        return null;
      }
      final snapshot = SessionPlanSnapshotModel.fromJsonObject({
        ...jsonPayload.cast<String, dynamic>(),
        if (jsonPayload['sessionId'] == null &&
            (payload['sessionId'] ?? event.sessionId) != null)
          'sessionId': payload['sessionId'] ?? event.sessionId,
      }, updatedAt: event.timestamp);
      return snapshot.isEmpty ? null : snapshot;
    }
    return null;
  }

  static SessionPlanSnapshotModel? fromTimelineItem(AgentTimelineItem item) {
    if (item.kind != 'todo' || item.entries.isEmpty) {
      return null;
    }
    final rawTitle = item.title?.trim() ?? '';
    final explanation = rawTitle.isEmpty || rawTitle == '任务清单'
        ? null
        : rawTitle;
    final updatedAt = item.updatedAt?.trim().isNotEmpty == true
        ? item.updatedAt!
        : item.createdAt;
    final snapshot = SessionPlanSnapshotModel.fromJsonObject({
      'sessionId': item.sessionId,
      'threadId': '',
      'turnId': item.turnId ?? '',
      'explanation': ?explanation,
      'steps': item.entries,
    }, updatedAt: updatedAt);
    return snapshot.isEmpty ? null : snapshot;
  }

  static SessionPlanSnapshotModel? fromEvents(
    List<GatewayEvent> events, {
    Iterable<AgentTimelineItem> timelineItems = const [],
    bool completeIfTerminalSession = false,
  }) {
    SessionPlanSnapshotModel? latestSnapshot;
    for (final event in events) {
      final snapshot = SessionPlanSnapshotModel.fromEvent(event);
      if (snapshot != null) {
        latestSnapshot = latestSnapshot == null
            ? snapshot
            : latestSnapshot.latest(snapshot);
      }
    }
    for (final item in timelineItems) {
      final snapshot = SessionPlanSnapshotModel.fromTimelineItem(item);
      if (snapshot != null) {
        latestSnapshot = latestSnapshot == null
            ? snapshot
            : latestSnapshot.latest(snapshot);
      }
    }
    if (completeIfTerminalSession) {
      return latestSnapshot?.asCompleted();
    }
    return latestSnapshot;
  }

  SessionPlanSnapshotModel asCompleted() {
    if (!hasUnfinishedSteps) {
      return this;
    }

    return SessionPlanSnapshotModel(
      sessionId: sessionId,
      threadId: threadId,
      turnId: turnId,
      explanation: explanation,
      steps: steps
          .map(
            (item) => SessionPlanStepModel(
              step: item.step,
              status: SessionPlanStepModel.completed,
            ),
          )
          .toList(growable: false),
      updatedAt: updatedAt,
    );
  }

  static String? _normalizeOptionalText(Object? value) {
    final text = value?.toString().trim();
    if (text == null || text.isEmpty || text == 'null') {
      return null;
    }
    return text;
  }

  static List<SessionPlanStepModel> _alignSteps(
    List<SessionPlanStepModel> steps,
  ) {
    final activeStepIndex = steps.indexWhere((item) => item.isInProgress);
    if (activeStepIndex <= 0) {
      return steps;
    }

    // 旧 Gateway 历史里可能存在“后一步进行中，前一步仍 pending”的快照。
    // App 解析时补成单调进度，避免浮窗进度和当前任务错位。
    return [
      for (var index = 0; index < steps.length; index += 1)
        index < activeStepIndex && steps[index].isPending
            ? SessionPlanStepModel(
                step: steps[index].step,
                status: SessionPlanStepModel.completed,
              )
            : steps[index],
    ];
  }
}
