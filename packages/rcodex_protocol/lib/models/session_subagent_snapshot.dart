import '../l10n/protocol_text.dart';
import 'gateway_event.dart';

class SessionSubagentModel {
  const SessionSubagentModel({
    required this.id,
    required this.name,
    required this.status,
    required this.updatedAt,
    this.revision = 0,
    this.role,
    this.task,
    this.summary,
    this.result,
    this.error,
    this.threadId,
    this.turnId,
    this.parentTurnId,
    this.originToolCallId,
    this.toolCallCount,
    this.lastToolActivityAt,
    this.activityType,
    this.activitySummary,
    this.lastActivityAt,
  });

  static const String pending = 'pending';
  static const String running = 'running';
  static const String interrupted = 'interrupted';
  static const String completed = 'completed';
  static const String failed = 'failed';
  static const String waitingApproval = 'waitingApproval';

  final String id;
  final String name;
  final String status;
  final int revision;
  final String? role;
  final String? task;
  final String? summary;
  final String? result;
  final String? error;
  final String? threadId;
  final String? turnId;
  // 父发起锚独立于子运行轮次；工具指标只接受协议里的可靠累计值。
  final String? parentTurnId;
  final String? originToolCallId;
  final int? toolCallCount;
  final DateTime? lastToolActivityAt;
  final String? activityType;
  final String? activitySummary;
  final String? lastActivityAt;
  final String updatedAt;

  bool get isPending => status == pending;
  bool get isRunning => status == running;
  bool get isInterrupted => status == interrupted;
  bool get isCompleted => status == completed;
  bool get isFailed => status == failed;
  bool get isWaitingApproval => status == waitingApproval;
  bool get isTerminal => isCompleted || isFailed;

  SessionSubagentModel copyWith({
    String? status,
    String? updatedAt,
    String? activityType,
    String? activitySummary,
    String? lastActivityAt,
    String? parentTurnId,
    String? originToolCallId,
    int? toolCallCount,
    DateTime? lastToolActivityAt,
  }) {
    return SessionSubagentModel(
      id: id,
      name: name,
      status: status ?? this.status,
      revision: revision,
      role: role,
      task: task,
      summary: summary,
      result: result,
      error: error,
      threadId: threadId,
      turnId: turnId,
      parentTurnId: _normalizeAnchor(parentTurnId) ?? this.parentTurnId,
      originToolCallId:
          _normalizeAnchor(originToolCallId) ?? this.originToolCallId,
      toolCallCount:
          _normalizeToolCallCount(toolCallCount) ?? this.toolCallCount,
      lastToolActivityAt: lastToolActivityAt ?? this.lastToolActivityAt,
      activityType: activityType ?? this.activityType,
      activitySummary: activitySummary ?? this.activitySummary,
      lastActivityAt: lastActivityAt ?? this.lastActivityAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }

  factory SessionSubagentModel.fromJson(
    Map<String, dynamic> json, {
    required String fallbackUpdatedAt,
  }) {
    final id = _normalizeRequiredText(
      json['id'] ?? json['agentId'] ?? json['subagentId'] ?? json['threadId'],
    );
    final name =
        _normalizeOptionalText(
          json['name'] ??
              json['nickname'] ??
              json['displayName'] ??
              json['title'] ??
              json['role'],
        ) ??
        (id.isEmpty
            ? ''
            : ProtocolText.subagentFallbackName(
                id.length > 6 ? id.substring(0, 6) : id,
              ));

    final rawRevision = json['revision'];
    return SessionSubagentModel(
      id: id,
      name: name,
      status: _normalizeStatus(
        json['status'] ?? json['state'] ?? json['phase'],
      ),
      revision: rawRevision is int && rawRevision > 0 ? rawRevision : 0,
      role: _normalizeOptionalText(json['role']),
      task: _normalizeOptionalText(
        json['task'] ?? json['taskName'] ?? json['currentTask'],
      ),
      summary: _normalizeOptionalText(json['summary'] ?? json['message']),
      result: _normalizeOptionalText(json['result'] ?? json['conclusion']),
      error: _normalizeOptionalText(json['error']),
      threadId: _normalizeOptionalText(json['threadId']),
      turnId: _normalizeOptionalText(json['turnId']),
      parentTurnId: _normalizeAnchor(json['parentTurnId']),
      originToolCallId: _normalizeAnchor(json['originToolCallId']),
      toolCallCount: _normalizeToolCallCount(json['toolCallCount']),
      lastToolActivityAt: json['lastToolActivityAt'] is String
          ? DateTime.tryParse(json['lastToolActivityAt'] as String)?.toUtc()
          : null,
      activityType: _normalizeActivityType(json['activityType']),
      activitySummary: _limitOptionalText(json['activitySummary'], 400),
      lastActivityAt: _normalizeOptionalText(json['lastActivityAt']),
      updatedAt: _normalizeOptionalText(json['updatedAt']) ?? fallbackUpdatedAt,
    );
  }

  SessionSubagentModel merge(SessionSubagentModel next) {
    if (revision > 0 && next.revision <= revision) return this;
    if (next.revision == 0) {
      final currentTime = DateTime.tryParse(updatedAt);
      final nextTime = DateTime.tryParse(next.updatedAt);
      if (currentTime != null &&
          nextTime != null &&
          nextTime.isBefore(currentTime)) {
        return this;
      }
      final newer =
          currentTime != null &&
          nextTime != null &&
          nextTime.isAfter(currentTime);
      final newTurn = next.turnId != null && next.turnId != turnId;
      // 兼容旧 Gateway；仅更新的启动或新轮次可越过终态，普通迟到 active 无效。
      if (isTerminal &&
          !next.isTerminal &&
          !(newer && (newTurn || next.activityType == 'starting'))) {
        return this;
      }
    }
    final restarted =
        (isTerminal || isInterrupted) &&
        (next.isRunning || next.isWaitingApproval);
    final changedThread = next.threadId != null && next.threadId != threadId;
    final newRun =
        restarted ||
        changedThread ||
        (next.turnId != null && next.turnId != turnId);
    final nextParent = _normalizeAnchor(next.parentTurnId);
    final nextOrigin = _normalizeAnchor(next.originToolCallId);
    // 子 turn 变化只清指标；换线程或明确的新父发起才整体重绑锚，避免拼接新旧字段。
    final rebindOrigin =
        changedThread ||
        (nextParent != null &&
            parentTurnId != null &&
            nextParent != parentTurnId) ||
        (nextOrigin != null &&
            originToolCallId != null &&
            nextOrigin != originToolCallId);
    final previousCount = newRun
        ? null
        : _normalizeToolCallCount(toolCallCount);
    final nextCount = _normalizeToolCallCount(next.toolCallCount);
    final previousToolAt = newRun ? null : lastToolActivityAt;
    final nextToolAt = next.lastToolActivityAt;
    return SessionSubagentModel(
      id: id,
      name: next.name.isNotEmpty ? next.name : name,
      status: next.status,
      revision: next.revision,
      role: next.role ?? role,
      task: next.task ?? task,
      summary: next.summary ?? summary,
      result: next.result ?? (restarted ? null : result),
      error: next.error ?? (restarted ? null : error),
      threadId: next.threadId ?? threadId,
      turnId: next.turnId ?? turnId,
      parentTurnId: nextParent ?? (rebindOrigin ? null : parentTurnId),
      originToolCallId: nextOrigin ?? (rebindOrigin ? null : originToolCallId),
      toolCallCount: nextCount == null
          ? previousCount
          : previousCount != null && previousCount > nextCount
          ? previousCount
          : nextCount,
      lastToolActivityAt:
          nextToolAt != null &&
              (previousToolAt == null || nextToolAt.isAfter(previousToolAt))
          ? nextToolAt
          : previousToolAt,
      activityType: next.activityType ?? activityType,
      activitySummary: next.activitySummary ?? activitySummary,
      lastActivityAt: next.lastActivityAt ?? lastActivityAt,
      updatedAt: next.updatedAt,
    );
  }

  static String? _normalizeAnchor(Object? value) =>
      value is String ? _normalizeOptionalText(value) : null;

  static int? _normalizeToolCallCount(Object? value) =>
      value is int && value >= 0 && value <= 9007199254740991 ? value : null;

  static String _normalizeStatus(Object? value) {
    final rawValue = value is Map ? value['status'] ?? value['type'] : value;
    final normalized = rawValue?.toString().trim().toLowerCase();
    if ({
      'running',
      'inprogress',
      'in_progress',
      'active',
      'started',
      'working',
    }.contains(normalized)) {
      return running;
    }
    if ({
      'completed',
      'complete',
      'done',
      'succeeded',
      'success',
      'idle',
    }.contains(normalized)) {
      return completed;
    }
    if ({
      'failed',
      'failure',
      'error',
      'systemerror',
      'system_error',
      'cancelled',
      'canceled',
    }.contains(normalized)) {
      return failed;
    }
    if ({
      'interrupted',
      'interrupt',
      'stopped',
      'aborted',
    }.contains(normalized)) {
      return interrupted;
    }
    if ({
      'waitingapproval',
      'waiting_approval',
      'approval',
      'blocked',
    }.contains(normalized)) {
      return waitingApproval;
    }
    return pending;
  }

  static String _normalizeRequiredText(Object? value) {
    return value?.toString().trim() ?? '';
  }

  static String? _normalizeOptionalText(Object? value) {
    final text = value?.toString().trim();
    if (text == null || text.isEmpty || text == 'null') {
      return null;
    }
    return text;
  }

  static String? _limitOptionalText(Object? value, int maxLength) {
    final text = _normalizeOptionalText(value);
    if (text == null) {
      return null;
    }
    return text.length <= maxLength ? text : text.substring(0, maxLength);
  }

  static String? _normalizeActivityType(Object? value) {
    final normalized = _normalizeOptionalText(value);
    return const {
          'starting',
          'message',
          'command',
          'fileChange',
          'tool',
          'waiting',
          'approval',
          'completed',
          'interrupted',
          'failed',
        }.contains(normalized)
        ? normalized
        : null;
  }
}

class SessionSubagentSnapshotModel {
  const SessionSubagentSnapshotModel({
    required this.sessionId,
    required this.threadId,
    required this.agents,
    required this.updatedAt,
    this.turnId,
    this.parentWaiting = false,
  });

  final String sessionId;
  final String threadId;
  final String? turnId;
  final bool parentWaiting;
  final List<SessionSubagentModel> agents;
  final String updatedAt;

  static const int maxAgents = 20;

  bool get isEmpty => agents.isEmpty;
  int get totalCount => agents.length;
  int get runningCount => agents.where((item) => item.isRunning).length;
  int get activeCount => activeAgents.length;
  int get interruptedCount => agents.where((item) => item.isInterrupted).length;
  int get completedCount => agents.where((item) => item.isCompleted).length;
  bool get hasActiveAgents => agents.any(
    (item) => item.isRunning || item.isWaitingApproval || item.isPending,
  );
  List<SessionSubagentModel> get activeAgents => agents
      .where((item) => !item.isTerminal && !item.isInterrupted)
      .toList(growable: false);
  List<SessionSubagentModel> get interruptedAgents =>
      agents.where((item) => item.isInterrupted).toList(growable: false);
  List<SessionSubagentModel> get doneAgents =>
      agents.where((item) => item.isTerminal).toList(growable: false);

  SessionSubagentModel? get activeAgent {
    for (final agent in agents) {
      if (agent.isRunning) {
        return agent;
      }
    }
    for (final agent in agents) {
      if (agent.isWaitingApproval) {
        return agent;
      }
    }
    for (final agent in agents) {
      if (agent.isPending) {
        return agent;
      }
    }
    return agents.isEmpty ? null : agents.last;
  }

  factory SessionSubagentSnapshotModel.fromJsonObject(
    Map<String, dynamic> json, {
    required String updatedAt,
  }) {
    final rawAgents = json['agents'] is List
        ? json['agents'] as List
        : json['subagents'] is List
        ? json['subagents'] as List
        : const [];
    final agents = rawAgents
        .whereType<Map>()
        .map(
          (item) => SessionSubagentModel.fromJson(
            item.cast<String, dynamic>(),
            fallbackUpdatedAt: updatedAt,
          ),
        )
        .where((item) => item.id.isNotEmpty && item.name.isNotEmpty)
        .toList(growable: false);

    return SessionSubagentSnapshotModel(
      sessionId: json['sessionId']?.toString() ?? '',
      threadId: json['threadId']?.toString() ?? '',
      turnId: _normalizeOptionalText(json['turnId']),
      parentWaiting: json['parentWaiting'] == true,
      agents: agents,
      updatedAt: updatedAt,
    );
  }

  static SessionSubagentSnapshotModel? fromEvent(GatewayEvent event) {
    if (event.type != 'session-subagents-updated') {
      return null;
    }

    final payload = event.payload;
    if (payload == null) {
      return null;
    }

    final snapshot = SessionSubagentSnapshotModel.fromJsonObject(
      payload,
      updatedAt: event.timestamp,
    );
    return snapshot.isEmpty ? null : snapshot;
  }

  static SessionSubagentSnapshotModel? fromEvents(
    List<GatewayEvent> events, {
    int limit = maxAgents,
    String? provider,
  }) {
    final boundedLimit = limit.clamp(1, 200);
    final starts = <String, (String, String)>{};
    SessionSubagentSnapshotModel? latest;
    SessionSubagentSnapshotModel mergeSnapshot(
      SessionSubagentSnapshotModel? current,
      SessionSubagentSnapshotModel next,
    ) {
      final previous =
          current ??
          SessionSubagentSnapshotModel(
            sessionId: next.sessionId,
            threadId: next.threadId,
            agents: const [],
            updatedAt: next.updatedAt,
          );
      return previous.merge(next, limit: boundedLimit);
    }

    for (final event in events) {
      if (provider == 'codex' && event.type == 'session-output') {
        final data = event.payload?['jsonPayload'];
        final item = data is Map ? data['item'] : null;
        if (data is Map &&
            item is Map &&
            item['type'] == 'subAgentActivity' &&
            item['kind'] == 'started') {
          final child = _normalizeOptionalText(item['agentThreadId']);
          final turn = _normalizeOptionalText(data['turnId']);
          final call = _normalizeOptionalText(item['id']);
          if (child != null && turn != null && call != null) {
            starts[child] = (turn, call);
            if (starts.length > boundedLimit) starts.remove(starts.keys.first);
          }
        }
      }
      final snapshot = SessionSubagentSnapshotModel.fromEvent(event);
      if (snapshot != null) {
        latest = mergeSnapshot(latest, snapshot);
        continue;
      }

      final collabSnapshot = _fromCollabEvent(event, latest);
      if (collabSnapshot != null) {
        latest = mergeSnapshot(latest, collabSnapshot);
        continue;
      }

      if (event.type == 'session-finished' && latest != null) {
        final status = event.payload?['status']?.toString();
        final terminalStatus = status == 'failed' || status == 'cancelled'
            ? SessionSubagentModel.failed
            : SessionSubagentModel.completed;
        latest = SessionSubagentSnapshotModel(
          sessionId: latest.sessionId,
          threadId: latest.threadId,
          turnId: latest.turnId,
          parentWaiting: false,
          agents: [
            for (final agent in latest.agents)
              agent.isTerminal ||
                      agent.isInterrupted ||
                      (DateTime.tryParse(event.timestamp)?.isBefore(
                            DateTime.tryParse(agent.updatedAt) ??
                                DateTime(1970),
                          ) ??
                          false)
                  ? agent
                  : agent.copyWith(
                      status: terminalStatus,
                      updatedAt: event.timestamp,
                    ),
          ],
          updatedAt: event.timestamp,
        );
      }
    }
    if (latest == null || (provider != 'claude-code' && starts.isEmpty)) {
      return latest;
    }
    // 兼容父锚只在最终结果恢复，不能参与乱序/revision 合并，也不能借用快照顶层 turn。
    return SessionSubagentSnapshotModel(
      sessionId: latest.sessionId,
      threadId: latest.threadId,
      turnId: latest.turnId,
      parentWaiting: latest.parentWaiting,
      updatedAt: latest.updatedAt,
      agents: [
        for (final agent in latest.agents)
          provider == 'claude-code' &&
                  agent.parentTurnId == null &&
                  agent.turnId != null
              ? agent.copyWith(parentTurnId: agent.turnId)
              : agent.parentTurnId == null &&
                    agent.originToolCallId == null &&
                    starts.containsKey(agent.threadId)
              ? agent.copyWith(
                  parentTurnId: starts[agent.threadId]!.$1,
                  originToolCallId: starts[agent.threadId]!.$2,
                )
              : agent,
      ],
    );
  }

  static SessionSubagentSnapshotModel? _fromCollabEvent(
    GatewayEvent event,
    SessionSubagentSnapshotModel? previous,
  ) {
    if (event.type != 'session-output') {
      return null;
    }
    final jsonPayload = event.payload?['jsonPayload'];
    if (jsonPayload is! Map) {
      return null;
    }
    final item = jsonPayload['item'];
    if (item is! Map || item['type'] != 'collabAgentToolCall') {
      return null;
    }
    final tool = item['tool']?.toString().trim().toLowerCase();
    final rawIds = item['receiverThreadIds'];
    final ids = rawIds is List
        ? rawIds
              .map((value) => value?.toString().trim() ?? '')
              .where((value) => value.isNotEmpty)
              .toList()
        : <String>[];
    final rawStates = item['agentsStates'];
    if (ids.isEmpty && rawStates is Map) {
      ids.addAll(
        rawStates.keys
            .map((value) => value?.toString().trim() ?? '')
            .where((value) => value.isNotEmpty),
      );
    }
    if (ids.isEmpty && item['agentId'] != null) {
      ids.add(item['agentId'].toString().trim());
    }
    if (ids.isEmpty) {
      return null;
    }

    final previousById = <String, SessionSubagentModel>{
      for (final agent in previous?.agents ?? const <SessionSubagentModel>[])
        agent.id: agent,
    };
    final agents = <SessionSubagentModel>[];
    if (tool == 'spawnagent') {
      final prompt = item['prompt']?.toString().trim() ?? '';
      final firstLine = prompt
          .split(RegExp(r'\r?\n'))
          .map((line) => line.trim())
          .firstWhere((line) => line.isNotEmpty, orElse: () => '');
      final states = rawStates;
      for (final id in ids) {
        agents.add(
          SessionSubagentModel(
            id: id,
            name: firstLine.isNotEmpty
                ? _limitText(firstLine, 80)
                : ProtocolText.subagentFallbackName(
                    id.length > 6 ? id.substring(0, 6) : id,
                  ),
            status: SessionSubagentModel._normalizeStatus(
              states is Map ? states[id] ?? 'running' : 'running',
            ),
            task: firstLine.isEmpty ? null : _limitText(firstLine, 80),
            summary: prompt.isEmpty ? null : _limitText(prompt, 400),
            threadId: id,
            // spawn 的轮次属于父调用，不能冒充子 Agent 的运行轮次。
            parentTurnId:
                _normalizeOptionalText(jsonPayload['turnId']) ??
                (jsonPayload['turn'] is Map
                    ? _normalizeOptionalText((jsonPayload['turn'] as Map)['id'])
                    : null) ??
                _normalizeOptionalText(event.payload?['turnId']),
            originToolCallId: _normalizeOptionalText(item['id']),
            activityType: 'starting',
            activitySummary: ProtocolText.current('子 Agent 正在启动'),
            lastActivityAt: event.timestamp,
            updatedAt: event.timestamp,
          ),
        );
      }
    } else if (tool == 'closeagent' || tool == 'wait') {
      final states = rawStates;
      for (final id in ids) {
        final existing = previousById[id];
        if (existing == null) {
          continue;
        }
        agents.add(
          existing.copyWith(
            status: tool == 'closeagent'
                ? SessionSubagentModel.completed
                : SessionSubagentModel._normalizeStatus(
                    states is Map
                        ? states[id] ?? existing.status
                        : existing.status,
                  ),
            activityType: tool == 'closeagent' ? 'completed' : null,
            activitySummary: tool == 'closeagent'
                ? ProtocolText.current('子 Agent 已完成')
                : null,
            lastActivityAt: tool == 'closeagent' ? event.timestamp : null,
            updatedAt: event.timestamp,
          ),
        );
      }
    }
    if (agents.isEmpty) {
      return null;
    }
    return SessionSubagentSnapshotModel(
      sessionId: event.sessionId ?? previous?.sessionId ?? '',
      threadId: jsonPayload['threadId']?.toString() ?? previous?.threadId ?? '',
      turnId: _normalizeOptionalText(jsonPayload['turnId']) ?? previous?.turnId,
      parentWaiting: tool == 'wait',
      agents: agents,
      updatedAt: event.timestamp,
    );
  }

  SessionSubagentSnapshotModel merge(
    SessionSubagentSnapshotModel next, {
    int limit = maxAgents,
  }) {
    final boundedLimit = limit.clamp(1, 200);
    final byId = <String, SessionSubagentModel>{};
    // 按到达顺序逐条裁剪，单个大快照也不能绕过容量；避免临时索引随事件数增长。
    for (final source in [agents, next.agents]) {
      for (final agent in source) {
        byId[agent.id] = byId[agent.id]?.merge(agent) ?? agent;
        if (byId.length > boundedLimit) byId.remove(byId.keys.first);
      }
    }
    final boundedAgents = byId.values.toList(growable: false);
    return SessionSubagentSnapshotModel(
      sessionId: next.sessionId.isNotEmpty ? next.sessionId : sessionId,
      threadId: next.threadId.isNotEmpty ? next.threadId : threadId,
      turnId: next.turnId ?? turnId,
      parentWaiting: next.parentWaiting,
      agents: boundedAgents,
      updatedAt: next.updatedAt,
    );
  }

  static String? _normalizeOptionalText(Object? value) {
    final text = value?.toString().trim();
    if (text == null || text.isEmpty || text == 'null') {
      return null;
    }
    return text;
  }

  static String _limitText(String value, int maxLength) {
    return value.length <= maxLength ? value : value.substring(0, maxLength);
  }
}
