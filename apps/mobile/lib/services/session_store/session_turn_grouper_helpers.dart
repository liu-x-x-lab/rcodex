part of '../session_conversation_turn_grouper.dart';

SessionConversationTurnStatus _resolveStatus({
  required _TurnWindow? window,
  required String? turnId,
  required String? activeTurnId,
  required String sessionStatus,
  required bool isLastTurn,
}) {
  if (window?.completedAt != null) {
    return _statusFromRaw(window?.status, completedFallback: true);
  }

  final normalizedActiveTurnId = activeTurnId?.trim() ?? '';
  if (isLastTurn &&
      _isActiveSessionStatus(sessionStatus) &&
      (normalizedActiveTurnId.isEmpty || normalizedActiveTurnId == turnId)) {
    return SessionConversationTurnStatus.running;
  }

  if (!isLastTurn) {
    return SessionConversationTurnStatus.completed;
  }

  return _statusFromRaw(sessionStatus, completedFallback: false);
}

SessionConversationTurnStatus _statusFromRaw(
  String? value, {
  required bool completedFallback,
}) {
  switch (value?.trim().toLowerCase()) {
    case 'starting':
    case 'running':
    case 'waiting-approval':
    case 'inprogress':
    case 'in_progress':
      return SessionConversationTurnStatus.running;
    case 'completed':
      return SessionConversationTurnStatus.completed;
    case 'failed':
    case 'error':
      return SessionConversationTurnStatus.failed;
    case 'cancelled':
    case 'canceled':
    case 'interrupted':
      return SessionConversationTurnStatus.cancelled;
    default:
      return completedFallback
          ? SessionConversationTurnStatus.completed
          : SessionConversationTurnStatus.unknown;
  }
}

ChatMessageModel? _resolveFinalAnswer(
  List<ChatMessageModel> messages,
  bool isRunning,
) {
  var hasNewerStageMessage = false;
  String? trailingDiffTurnId;
  for (final message in messages.reversed) {
    // session-finished 只是当前轮的终态提示，不是下一轮处理过程。
    // 兼容进程内既有消息没有 eventType 的情况，不再隐藏已完成回答及其文件清单。
    if (message.isSystem &&
        (message.eventType == 'session-finished' ||
            message.id.startsWith('finish-'))) {
      continue;
    }
    // 同轮 Diff 可能晚于最终回答抵达，只作为收尾元数据；未知或冲突轮次
    // 仍视为新过程，避免缺少用户锚点的历史窗口把旧回答提升到下一轮。
    if (message.eventType == 'turn/diff/updated') {
      final diffTurnId = message.turnId?.trim();
      if (diffTurnId != null && diffTurnId.isNotEmpty) {
        if (trailingDiffTurnId != null && trailingDiffTurnId != diffTurnId) {
          hasNewerStageMessage = true;
        }
        trailingDiffTurnId ??= diffTurnId;
        continue;
      }
    }
    if (message.isAssistant && message.isFinalAnswer) {
      // 长会话窗口可能暂时缺少中间用户锚点；旧回答后已有新过程消息时，
      // 保留它的原始位置，避免跨轮提升到当前处理过程底部。
      if (hasNewerStageMessage ||
          (trailingDiffTurnId != null &&
              trailingDiffTurnId != message.turnId?.trim())) {
        return null;
      }
      return message;
    }
    hasNewerStageMessage = true;
  }
  if (isRunning) {
    return null;
  }

  final assistants = messages
      // 独立图片属于过程展示，不参与旧协议的阶段检测或最终回答推断。
      .where(
        (message) =>
            message.isAssistant &&
            message.eventType != 'session-generated-image',
      )
      .toList(growable: false);
  if (assistants.any((message) => message.assistantPhase != null)) {
    return null;
  }
  for (final message in assistants.reversed) {
    if (message.isComplete) {
      return message;
    }
  }
  return null;
}

_ResolvedElapsed _resolveElapsed({
  required _PendingTurnEntry pending,
  required List<ChatMessageModel> visibleMessages,
  required _TurnWindow? window,
  required bool isRunning,
  required DateTime? activeTurnStartedAt,
  required DateTime now,
}) {
  final exactDuration = window?.duration;
  if (exactDuration != null) {
    return _ResolvedElapsed(exactDuration);
  }

  var startedAt = window?.startedAt;
  var trustedStart = startedAt != null;
  if (startedAt == null && isRunning && activeTurnStartedAt != null) {
    startedAt = activeTurnStartedAt;
    trustedStart = true;
  }
  startedAt ??= _parseTimestamp(pending.userMessage.timestamp);
  if (startedAt == null) {
    return const _ResolvedElapsed(null);
  }

  DateTime? endedAt = window?.completedAt;
  final ticking = endedAt == null && isRunning;
  if (ticking) {
    endedAt = now;
  }
  if (endedAt == null) {
    for (final message in visibleMessages.reversed) {
      endedAt = _parseTimestamp(message.timestamp);
      if (endedAt != null) {
        break;
      }
    }
  }
  if (endedAt == null) {
    return const _ResolvedElapsed(null);
  }

  final elapsed = endedAt.difference(startedAt);
  // 截断事件窗口可能只剩会话首轮提示和当前过程消息；这种时间跨度不可信，
  // 隐藏耗时比展示固定的“168 小时”更准确。
  final limit = trustedStart
      ? null
      : SessionConversationTurnGrouper._maximumFallbackElapsed;
  final Duration? value = elapsed.isNegative
      ? Duration.zero
      : (limit != null && elapsed > limit ? null : elapsed);
  return ticking
      ? _ResolvedElapsed(value, runningSince: startedAt, runningLimit: limit)
      : _ResolvedElapsed(value);
}

Map<String, _TurnWindow> _buildTurnWindows(List<GatewayEvent> events) {
  final windows = <String, _TurnWindow>{};
  final explicitCompleted = <String>{};
  String? recentTurnId;
  DateTime? recentStartedAt;
  for (final event in events) {
    final payload = event.payload ?? const <String, dynamic>{};
    if (event.type == 'session-user-input') {
      recentTurnId = null;
      recentStartedAt = _parseTimestamp(event.timestamp);
    }
    if (event.type == 'session-finished') {
      final session = payload['session'];
      final id =
          (payload['turnId'] ??
                  (session is Map
                      ? session['activeTurnId'] ??
                            session['lastCompletedTurnId']
                      : null) ??
                  recentTurnId)
              ?.toString() ??
          'legacy-finished-${event.timestamp}';
      // 旧 Pi 只有 session-finished；用该轮输出 ID 关联，规范事件优先。
      if (!explicitCompleted.contains(id)) {
        final current =
            windows[id] ?? _TurnWindow(id: id, startedAt: recentStartedAt);
        windows[id] = current.copyWith(
          completedAt: _parseTimestamp(event.timestamp),
          status:
              (payload['status'] ?? (session is Map ? session['status'] : null))
                  ?.toString(),
        );
      }
      recentTurnId = null;
      recentStartedAt = null;
    }
    if (event.type != 'session-output') {
      continue;
    }
    final eventType = payload['eventType']?.toString() ?? '';
    final jsonPayload =
        (payload['jsonPayload'] as Map?)?.cast<String, dynamic>() ??
        const <String, dynamic>{};
    final turn =
        (jsonPayload['turn'] as Map?)?.cast<String, dynamic>() ??
        const <String, dynamic>{};
    final id = (turn['id'] ?? jsonPayload['turnId'])?.toString().trim() ?? '';
    if (id.isEmpty) {
      continue;
    }
    recentTurnId = id;
    recentStartedAt ??= _parseTimestamp(event.timestamp);
    if (eventType != 'turn/started' && eventType != 'turn/completed') {
      continue;
    }
    final current = windows[id] ?? _TurnWindow(id: id);
    if (eventType == 'turn/started' && current.completedAt != null) continue;
    if (eventType == 'turn/completed') explicitCompleted.add(id);
    final timestamp = _parseTimestamp(event.timestamp);
    windows[id] = current.copyWith(
      startedAt: eventType == 'turn/started' ? timestamp : null,
      completedAt: eventType == 'turn/completed' ? timestamp : null,
      duration: eventType == 'turn/completed'
          ? _parseDuration(turn['durationMs'])
          : null,
      status: turn['status']?.toString(),
    );
  }
  return windows;
}

_PendingTurnEntry? _nextTurn(List<_PendingEntry> entries, int startIndex) {
  for (var index = startIndex; index < entries.length; index++) {
    final entry = entries[index];
    if (entry is _PendingTurnEntry) {
      return entry;
    }
  }
  return null;
}

bool _hasVisibleContent(ChatMessageModel message) {
  if (!message.isAssistant) {
    return true;
  }
  return message.text.trim().isNotEmpty ||
      message.attachments.isNotEmpty ||
      message.generatedImages.isNotEmpty ||
      message.workspaceFileRefs.isNotEmpty ||
      message.contentBlocks.isNotEmpty ||
      message.memoryCitation != null ||
      (message.details?.isNotEmpty ?? false);
}

bool _isActiveSessionStatus(String status) {
  return status == 'starting' ||
      status == 'running' ||
      status == 'waiting-approval';
}

DateTime? _parseTimestamp(String value) {
  final parsed = DateTime.tryParse(value.trim());
  return parsed?.toUtc();
}

Duration? _parseDuration(Object? value) {
  final milliseconds = value is num
      ? value
      : num.tryParse(value?.toString().trim() ?? '');
  if (milliseconds == null || !milliseconds.isFinite || milliseconds < 0) {
    return null;
  }
  return Duration(microseconds: (milliseconds * 1000).round());
}

int _maxInt(int left, int right) => left > right ? left : right;

sealed class _PendingEntry {}

final class _PendingStandaloneEntry extends _PendingEntry {
  _PendingStandaloneEntry(this.message);

  final ChatMessageModel message;
}

final class _PendingTurnEntry extends _PendingEntry {
  _PendingTurnEntry({required this.userMessage, required this.showUserMessage});

  final ChatMessageModel userMessage;
  final bool showUserMessage;
  final List<ChatMessageModel> messages = [];
}

final class _PendingStage {
  _PendingStage({
    required this.id,
    required this.firstMessage,
    this.assistantMessage,
  }) : lastMessage = firstMessage;

  final String id;
  final ChatMessageModel firstMessage;
  ChatMessageModel lastMessage;
  final ChatMessageModel? assistantMessage;
  final List<ChatMessageModel> processMessages = [];
}

class _TurnWindow {
  const _TurnWindow({
    required this.id,
    this.startedAt,
    this.completedAt,
    this.duration,
    this.status,
  });

  final String id;
  final DateTime? startedAt;
  final DateTime? completedAt;
  final Duration? duration;
  final String? status;

  _TurnWindow copyWith({
    DateTime? startedAt,
    DateTime? completedAt,
    Duration? duration,
    String? status,
  }) {
    return _TurnWindow(
      id: id,
      startedAt: startedAt ?? this.startedAt,
      completedAt: completedAt ?? this.completedAt,
      duration: duration ?? this.duration,
      status: status ?? this.status,
    );
  }
}

/// 分组时的耗时快照；运行中项额外携带计时起点，供展示层按时钟实时计算。
final class _ResolvedElapsed {
  const _ResolvedElapsed(this.value, {this.runningSince, this.runningLimit});

  final Duration? value;
  final DateTime? runningSince;
  final Duration? runningLimit;
}
