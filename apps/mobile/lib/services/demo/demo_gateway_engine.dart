import 'dart:async';

import 'package:http/http.dart' as http;

import '../../l10n/app_text.dart';
import '../../models/gateway_event.dart';
import '../../models/token_usage_dashboard.dart';
import 'demo_http_helpers.dart';
import 'demo_mode_config.dart';
import 'demo_seed_data.dart';

part 'demo_session_http_routes.dart';
part 'demo_aux_http_routes.dart';
part 'demo_session_runtime.dart';
part 'demo_collaboration_runtime.dart';

/// 本地离线「体验演示模式」内存态模拟引擎。
///
/// 统一承接 HTTP 请求路由与 WebSocket 实时事件广播：
/// - 0 真实网络请求与 0 磁盘持久化；
/// - 支持跟随 [AppText.isCurrentEnglish] 实时切换预置演示内容语言并保留用户新输入与审批态；
/// - 全部流式回复 `Timer` 注册于 [_activeTimers]，并在中断与 [reset] 时同步清理。
class DemoGatewayEngine {
  DemoGatewayEngine();

  static const int maxSessions = 50;
  static const int maxEventsPerSession = 300;
  static const int maxGroupMessages = 200;

  final StreamController<GatewayEvent> _eventBus =
      StreamController<GatewayEvent>.broadcast();
  final Set<Timer> _activeTimers = <Timer>{};
  final Map<String, Set<Timer>> _timersBySession = <String, Set<Timer>>{};

  bool _seeded = false;
  bool _lastEnglish = false;
  int _sequence = 100;

  List<Map<String, dynamic>> _seedSessions = <Map<String, dynamic>>[];
  final _drafts = <String, Map<String, dynamic>>{};
  final List<Map<String, dynamic>> _customSessions = <Map<String, dynamic>>[];
  final Map<String, String> _sessionStatusOverrides = <String, String>{};

  Map<String, List<Map<String, dynamic>>> _seedEvents =
      <String, List<Map<String, dynamic>>>{};
  final Map<String, List<Map<String, dynamic>>> _customEvents =
      <String, List<Map<String, dynamic>>>{};

  List<Map<String, dynamic>> _seedApprovals = <Map<String, dynamic>>[];
  final Map<String, String> _approvalDecisionOverrides = <String, String>{};

  Map<String, dynamic> _seedFileChanges = <String, dynamic>{};
  final Map<String, String> _seedDiffs = DemoSeedData.buildSeedDiffs();

  Map<String, dynamic> _seedBotGroup = <String, dynamic>{};
  List<Map<String, dynamic>> _seedBotGroupMessages = <Map<String, dynamic>>[];
  final List<Map<String, dynamic>> _customBotGroupMessages =
      <Map<String, dynamic>>[];

  List<Map<String, dynamic>> _seedBots = <Map<String, dynamic>>[];
  final Map<String, List<Map<String, dynamic>>> _customTaskBotMessages =
      <String, List<Map<String, dynamic>>>{};

  List<Map<String, dynamic>> _seedSchedules = <Map<String, dynamic>>[];
  final Map<String, String> _scheduleStatusOverrides = <String, String>{};
  final Map<String, int> _scheduleVersionBumps = <String, int>{};

  void _ensureSeeded() {
    final english = AppText.isCurrentEnglish;
    if (_seeded && _lastEnglish == english) {
      return;
    }
    _lastEnglish = english;
    _seeded = true;
    _seedSessions = DemoSeedData.buildSeedSessions(english: english);
    _seedEvents = DemoSeedData.buildSeedEvents(english: english);
    _seedApprovals = DemoSeedData.buildSeedApprovals(english: english);
    _seedFileChanges = DemoSeedData.buildSeedFileChanges(english: english);
    _seedBots = DemoSeedData.buildSeedBots(english: english);
    _seedBotGroup = DemoSeedData.buildSeedBotGroup(english: english);
    _seedBotGroupMessages = DemoSeedData.buildSeedBotGroupMessages(
      english: english,
    );
    _seedSchedules = DemoSeedData.buildSeedSchedules(english: english);
  }

  /// 清空演示内存状态并取消全部活跃定时器。
  void reset() {
    for (final timer in _activeTimers.toList()) {
      timer.cancel();
    }
    _activeTimers.clear();
    _timersBySession.clear();
    _seeded = false;
    _sequence = 100;
    _seedSessions = <Map<String, dynamic>>[];
    _drafts.clear();
    _customSessions.clear();
    _sessionStatusOverrides.clear();
    _seedEvents = <String, List<Map<String, dynamic>>>{};
    _customEvents.clear();
    _seedApprovals = <Map<String, dynamic>>[];
    _approvalDecisionOverrides.clear();
    _seedFileChanges = <String, dynamic>{};
    _seedBotGroup = <String, dynamic>{};
    _seedBotGroupMessages = <Map<String, dynamic>>[];
    _customBotGroupMessages.clear();
    _seedBots = <Map<String, dynamic>>[];
    _customTaskBotMessages.clear();
    _seedSchedules = <Map<String, dynamic>>[];
    _scheduleStatusOverrides.clear();
    _scheduleVersionBumps.clear();
  }

  /// 为 `GatewaySocket` 提供实时事件流订阅（按需按 `sessionId` 过滤）。
  Stream<GatewayEvent> openEventStream({
    String? sessionId,
    bool summaryOnly = false,
  }) {
    _ensureSeeded();
    final targetSessionId = sessionId?.trim();
    return _eventBus.stream.where((event) {
      if (summaryOnly) {
        return event.type == 'session-status' ||
            event.type == 'approval-requested' ||
            event.type == 'approval-resolved' ||
            event.type == 'botgroup-updated';
      }
      if (targetSessionId != null && targetSessionId.isNotEmpty) {
        return event.sessionId == null || event.sessionId == targetSessionId;
      }
      return true;
    });
  }

  /// 拦截并处理所有发往 `demo://local` 的 HTTP 请求。
  Future<http.StreamedResponse> handleHttp(http.BaseRequest request) async {
    _ensureSeeded();
    final english = AppText.isCurrentEnglish;
    final method = request.method.toUpperCase();
    final path = normalizeDemoPath(request.url.path);
    final query = request.url.queryParameters;

    // 1. 宿主机与硬件高危动作拦截（克制提示）
    if (_isUnsupportedHostAction(method, path)) {
      await readDemoRequestJsonBody(request);
      return demoUnsupportedActionResponse(request, english: english);
    }

    // 请求体只能消费一次，未命中时交给下一组路由。
    final base = _baseRoute(request, method, path, query, english);
    if (base != null) return base;
    final session = await _sessionRoute(request, method, path, query, english);
    if (session != null) return session;
    return _auxRoute(request, method, path, query, english);
  }

  bool _isUnsupportedHostAction(String method, String path) {
    if (path.startsWith('/console-api/system/proxy')) return true;
    if (method == 'GET') return false;
    if (path == '/system/restart' ||
        path == '/diagnostics/p2p-probe' ||
        path.startsWith('/gateway-update') ||
        path.startsWith('/console-api/gateway-update') ||
        path.startsWith('/boards/pairings') ||
        path.startsWith('/boards/') ||
        path.startsWith('/remote-nodes') ||
        path.startsWith('/runtimes/')) {
      return true;
    }
    if (path.startsWith('/providers/') &&
        (path.endsWith('/install') || path.endsWith('/uninstall'))) {
      return true;
    }
    return false;
  }

  void _emitStatus(String sessionId, String status) {
    if (_eventBus.isClosed) return;
    _eventBus.add(
      GatewayEvent(
        type: 'session-status',
        timestamp: DateTime.now().toUtc().toIso8601String(),
        sessionId: sessionId,
        payload: {'status': status},
      ),
    );
  }

  void _registerTimer(String key, Timer timer) {
    _activeTimers.add(timer);
    final bucket = _timersBySession.putIfAbsent(key, () => <Timer>{});
    bucket.add(timer);
    // 定时器到期后只通过显式 cancel/清理，在内部包裹无法获取自身引用，故由定期修剪完成态处理
    bucket.removeWhere((t) => !t.isActive);
    _activeTimers.removeWhere((t) => !t.isActive);
  }

  void _cancelTimersForSession(String key) {
    final bucket = _timersBySession.remove(key);
    if (bucket == null) return;
    for (final timer in bucket) {
      timer.cancel();
      _activeTimers.remove(timer);
    }
  }

  List<String> _splitChunks(String text, int chunkCount) {
    if (text.isEmpty) return const [''];
    final len = text.length;
    final step = (len / chunkCount).ceil().clamp(1, len);
    final result = <String>[];
    for (var i = 0; i < len; i += step) {
      final end = (i + step < len) ? i + step : len;
      result.add(text.substring(i, end));
    }
    return result;
  }
}

extension<T> on List<T> {
  T? get lastOrNull => isEmpty ? null : last;
}
