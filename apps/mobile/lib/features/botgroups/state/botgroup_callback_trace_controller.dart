import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/botgroup.dart';
import 'botgroup_conversation.dart';
import '../../../models/gateway_event.dart';
import 'botgroup_live_trace_parser.dart';

const int _maxCachedLiveTraces = 16;

class BotGroupCallbackTraceController extends ChangeNotifier {
  BotGroupCallbackTraceController({
    required this.chat,
    required this.fetchTasks,
    required this.submit,
    required this.fetchEvents,
    required this.activities,
    required this.visible,
    required this.focus,
    required this.publish,
  });
  final BotGroupConversation chat;
  final Future<Map<int, BotGroupCallbackTaskSummary>> Function() fetchTasks;
  final Future<BotGroupTaskCallbackState> Function(
    String,
    int,
    String,
    bool,
    bool,
  )
  submit;
  final Future<List<GatewayEvent>> Function(String) fetchEvents;
  final List<BotGroupLiveActivityModel> Function() activities;
  final bool Function() visible;
  final String? Function() focus;
  final VoidCallback publish;

  // 流水每 2.5 秒刷新，只有回传索引变动需要刷新消息卡片。
  final callbackRevision = ValueNotifier<int>(0);
  bool _disposed = false;
  bool get _active => !_disposed && chat.isCurrent();
  void _change(VoidCallback update) {
    if (!_active) return;
    update();
    callbackRevision.value++;
  }

  @override
  void dispose() {
    _disposed = true;
    stopPolling();
    _callbackTimer?.cancel();
    callbackRevision.dispose();
    super.dispose();
  }

  Timer? _callbackTimer;
  int _callbackRevision = 0;
  Map<int, BotGroupCallbackTaskSummary> callbacks = {};
  final receipts = <String, BotGroupTaskCallbackState>{};

  void refreshCallbacks() {
    if (!_active) return;
    _callbackTimer?.cancel();
    final revision = ++_callbackRevision;
    _callbackTimer = Timer(const Duration(milliseconds: 250), () async {
      try {
        final tasks = await fetchTasks();
        if (!_active || revision != _callbackRevision) return;
        _change(() {
          callbacks = tasks;
          receipts.clear();
        });
      } catch (_) {
        // 离线或旧网关不阻断群聊，保留同群回执。
      }
    });
  }

  final _returning = <String>{};
  Future<void> returnReply(
    BotGroupCallbackTaskSummary task,
    int seq,
    String summary,
    bool wake,
  ) async {
    if (!_active || task.groupId != chat.group.id || !_returning.add(task.id)) {
      throw StateError('该事项已失效');
    }
    final state = receipts[task.id] ?? task.callbackState;
    try {
      final receipt = await submit(
        task.id,
        seq,
        summary,
        wake,
        state?.status == 'failed' && state?.lastFinalSeq == seq,
      );
      if (!_active) return;
      _change(() => receipts[task.id] = receipt);
      refreshCallbacks();
    } finally {
      _returning.remove(task.id);
    }
  }

  final Map<String, BotGroupLiveTrace> liveTracesBySession =
      <String, BotGroupLiveTrace>{};
  final Set<String> _liveTraceInFlight = <String>{};
  Timer? _liveTraceTimer;

  // 弹层关闭再打开时，上一轮请求即使稍后返回也不覆盖新一轮。
  int _generation = 0;
  bool get polling => _liveTraceTimer != null;
  void stopPolling() {
    _generation++;
    _liveTraceInFlight.clear();
    _liveTraceTimer?.cancel();
    _liveTraceTimer = null;
  }

  void syncLiveTraceTimer() {
    final shouldPoll =
        _active &&
        visible() &&
        activities().any((a) => (a.sessionId?.trim() ?? '').isNotEmpty);
    if (!shouldPoll) {
      stopPolling();
      return;
    }
    if (_liveTraceTimer == null) {
      unawaited(refreshActiveLiveTraces(forceSessionId: focus()));
      _liveTraceTimer = Timer.periodic(
        const Duration(milliseconds: 2500),
        (_) => unawaited(refreshActiveLiveTraces(forceSessionId: focus())),
      );
    }
  }

  Future<void> refreshActiveLiveTraces({String? forceSessionId}) async {
    if (!_active || !visible() || activities().isEmpty) return;
    final generation = _generation;
    final targets = <String>[];
    if (forceSessionId != null && forceSessionId.trim().isNotEmpty) {
      targets.add(forceSessionId.trim());
    }
    for (final a in activities()) {
      if (targets.length >= 2) break;
      final sid = a.sessionId?.trim() ?? '';
      if (sid.isEmpty || targets.contains(sid)) continue;
      targets.add(sid);
    }
    if (targets.isEmpty) return;

    var updated = false;
    await Future.wait(
      targets.map((sid) async {
        if (_liveTraceInFlight.contains(sid)) return;
        _liveTraceInFlight.add(sid);
        try {
          final events = await fetchEvents(sid);
          if (!_active || generation != _generation || !visible()) return;
          final trace = extractBotGroupLiveTrace(events);
          liveTracesBySession[sid] = trace;
          while (liveTracesBySession.length > _maxCachedLiveTraces) {
            liveTracesBySession.remove(liveTracesBySession.keys.first);
          }
          updated = true;
        } catch (_) {
          // 单会话拉取异常不打断群聊主界面。
        } finally {
          if (generation == _generation) _liveTraceInFlight.remove(sid);
        }
      }),
    );
    if (updated && _active && generation == _generation) {
      notifyListeners();
      publish();
    }
  }
}
