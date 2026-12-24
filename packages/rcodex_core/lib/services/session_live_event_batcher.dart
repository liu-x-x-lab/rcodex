import 'package:rcodex_protocol/models/agent_timeline_item.dart';
import 'package:rcodex_protocol/models/gateway_event.dart';
import 'agent_timeline_window.dart';

typedef SessionLiveFlushScheduler = void Function(void Function() callback);

class SessionLiveEventBatch {
  const SessionLiveEventBatch({
    required this.events,
    required this.timeline,
    required this.removeMessageIds,
  });

  final List<GatewayEvent> events;
  final AgentTimelinePage timeline;
  final Set<String> removeMessageIds;
}

/// 将同一 Flutter 帧内的实时流水合并成一个 Store Action。
///
/// 控制面副作用仍由页面即时处理；这里只承载会导致消息列表重建的 Events、Timeline
/// 和乐观占位移除，避免高频 delta 逐条触发整页重排。
class SessionLiveEventBatcher {
  SessionLiveEventBatcher({required this.scheduleFlush, required this.onFlush});

  final SessionLiveFlushScheduler scheduleFlush;
  final void Function(SessionLiveEventBatch batch) onFlush;

  final List<GatewayEvent> _events = [];
  AgentTimelinePage _timeline = AgentTimelinePage.empty;
  final Set<String> _removeMessageIds = {};
  bool _scheduled = false;
  bool _disposed = false;
  int _scheduleGeneration = 0;
  int _debugFlushCount = 0;

  int get debugFlushCount => _debugFlushCount;

  void addEvent(GatewayEvent event) {
    if (_disposed) {
      return;
    }
    _events.add(event);
    _ensureScheduled();
  }

  void addTimeline(AgentTimelinePage timeline) {
    if (_disposed ||
        (timeline.items.isEmpty &&
            timeline.turnFileCounts.isEmpty &&
            timeline.turnFileChanges.isEmpty)) {
      return;
    }
    _timeline = AgentTimelineWindow.mergeLivePage(_timeline, timeline);
    _ensureScheduled();
  }

  void removeMessage(String? messageId) {
    if (_disposed) {
      return;
    }
    final normalized = messageId?.trim() ?? '';
    if (normalized.isEmpty) {
      return;
    }
    _removeMessageIds.add(normalized);
    _ensureScheduled();
  }

  void flushNow() {
    if (_disposed) {
      return;
    }
    _scheduled = false;
    _scheduleGeneration += 1;
    _flushPending();
  }

  void dispose() {
    _disposed = true;
    _scheduled = false;
    _scheduleGeneration += 1;
    _events.clear();
    _timeline = AgentTimelinePage.empty;
    _removeMessageIds.clear();
  }

  void _ensureScheduled() {
    if (_scheduled) {
      return;
    }
    _scheduled = true;
    final generation = ++_scheduleGeneration;
    scheduleFlush(() {
      if (_disposed || generation != _scheduleGeneration) {
        return;
      }
      _scheduled = false;
      _flushPending();
    });
  }

  void _flushPending() {
    if (_events.isEmpty &&
        _timeline.items.isEmpty &&
        _timeline.turnFileCounts.isEmpty &&
        _timeline.turnFileChanges.isEmpty &&
        _removeMessageIds.isEmpty) {
      return;
    }
    final batch = SessionLiveEventBatch(
      events: List.unmodifiable(_events),
      timeline: _timeline,
      removeMessageIds: Set.unmodifiable(_removeMessageIds),
    );
    _events.clear();
    _timeline = AgentTimelinePage.empty;
    _removeMessageIds.clear();
    _debugFlushCount += 1;
    onFlush(batch);
  }
}
