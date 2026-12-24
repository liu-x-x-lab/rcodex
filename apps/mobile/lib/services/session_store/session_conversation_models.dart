import 'dart:convert';

import '../../models/agent_timeline_item.dart';
import '../../models/chat_message.dart';
import '../../models/gateway_event.dart';
import '../../models/session_change.dart';

part 'session_conversation_size.dart';

/// 可跨详情页生命周期保存的唯一会话流水快照。
///
/// 消息、事件投影、Timeline、分页游标和文件摘要必须作为一个整体恢复，禁止缓存层
/// 再分别保存 messages/window 两份可能互相覆盖的数据。
class SessionConversationStoreSnapshot {
  const SessionConversationStoreSnapshot({
    required this.messages,
    required this.projectionEvents,
    required this.timeline,
    required this.hasMoreOlderEvents,
    required this.hasLoadedOlder,
    this.nextEventsBefore,
    required this.turnFileCounts,
    required this.turnFileChanges,
    this.latestEventCursor,
    this.hasConfirmedEventCursor = false,
  });

  final List<ChatMessageModel> messages;
  final List<GatewayEvent> projectionEvents;
  final AgentTimelinePage timeline;
  final bool hasMoreOlderEvents;
  final bool hasLoadedOlder;
  final String? nextEventsBefore;
  final Map<String, int> turnFileCounts;
  final Map<String, SessionTurnFileChangesModel> turnFileChanges;
  final String? latestEventCursor;
  final bool hasConfirmedEventCursor;

  int get estimatedBytes {
    var total = 0;
    for (final event in projectionEvents) {
      total += estimateSessionEventBytes(event);
    }
    for (final message in messages) {
      total += _estimatedMessageBytes(message);
    }
    for (final item in timeline.items) {
      total += _estimatedTimelineItemBytes(item);
    }
    return total;
  }
}

/// 会话流水的单一不可变状态。
///
/// 页面只读取该快照；Gateway、WebSocket 和乐观消息只能调用 Store Action，
/// 不能再在页面里各自维护一份消息列表。
class SessionConversationStoreState {
  const SessionConversationStoreState({
    required this.messages,
    required this.projectionEvents,
    required this.estimatedProjectionBytes,
    required this.timeline,
    required this.hasMoreOlderEvents,
    required this.nextEventsBefore,
    required this.loadingOlder,
    required this.hasLoadedOlder,
    required this.olderError,
    required this.turnFileCounts,
    required this.turnFileChanges,
    required this.latestEventCursor,
    required this.revision,
    required this.requestGeneration,
  });

  const SessionConversationStoreState.empty()
    : messages = const [],
      projectionEvents = const [],
      estimatedProjectionBytes = 0,
      timeline = AgentTimelinePage.empty,
      hasMoreOlderEvents = false,
      nextEventsBefore = null,
      loadingOlder = false,
      hasLoadedOlder = false,
      olderError = null,
      turnFileCounts = const {},
      turnFileChanges = const {},
      latestEventCursor = null,
      revision = 0,
      requestGeneration = 0;

  final List<ChatMessageModel> messages;
  final List<GatewayEvent> projectionEvents;
  final int estimatedProjectionBytes;
  final AgentTimelinePage timeline;
  final bool hasMoreOlderEvents;
  final String? nextEventsBefore;
  final bool loadingOlder;
  final bool hasLoadedOlder;
  final String? olderError;
  final Map<String, int> turnFileCounts;
  final Map<String, SessionTurnFileChangesModel> turnFileChanges;
  final String? latestEventCursor;
  final int revision;
  final int requestGeneration;

  bool get canLoadOlderEvents =>
      hasMoreOlderEvents && (nextEventsBefore?.trim().isNotEmpty ?? false);

  bool get canLoadOlderTimeline =>
      timeline.hasMore && (timeline.nextCursor?.trim().isNotEmpty ?? false);

  bool get canLoadOlder => canLoadOlderEvents || canLoadOlderTimeline;
}
