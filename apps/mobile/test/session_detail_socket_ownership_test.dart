import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/input_request.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/schedule_draft.dart';
import 'package:remote_vibecoding_mobile/screens/session_detail_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_socket.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_store.dart';
import 'package:remote_vibecoding_mobile/services/session_detail_cache_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues(const {});
  });

  testWidgets('详情页销毁时不释放父级共享 Socket', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final socket = _RecordingGatewaySocket();
    final session = _session('shared-detail-socket-session');

    await tester.pumpWidget(
      MaterialApp(
        home: SessionDetailScreen(
          namespaceId: 'socket-owner-space',
          config: _config,
          initialSession: session,
          gatewayApi: _SocketOwnershipGatewayApi(session),
          gatewaySocket: socket,
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(socket.connectedSessionIds, [session.id]);

    await tester.pumpWidget(const SizedBox.shrink());
    // 详情页现有的强制到底校准最多持续约 1 秒；销毁后推进虚拟时钟，
    // 让 mounted 防护消费掉已排队的延迟回调，避免把滚动计时器误判成 Socket 泄漏。
    await tester.pump(const Duration(seconds: 2));

    expect(socket.disposeCount, 0);
    expect(socket.disconnectedSessionIds, [session.id]);
    await socket.closeControllers();
  });

  testWidgets('A→B→A 切换立即恢复各自热快照且旧请求不能污染当前会话', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final socket = _RecordingGatewaySocket();
    final sessionA = _session('switch-session-a');
    final sessionB = _session('switch-session-b');
    _seedHotSnapshot(sessionA, 'A 的缓存回复');
    _seedHotSnapshot(sessionB, 'B 的缓存回复');
    final api = _SwitchingGatewayApi({
      sessionA.id: sessionA,
      sessionB.id: sessionB,
    });
    final selectedSession = ValueNotifier<RemoteSessionModel>(sessionA);
    addTearDown(selectedSession.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: ValueListenableBuilder<RemoteSessionModel>(
          valueListenable: selectedSession,
          builder: (context, session, child) => SessionDetailScreen(
            key: ValueKey('switch-${session.id}'),
            namespaceId: 'socket-owner-space',
            config: _config,
            initialSession: session,
            gatewayApi: api,
            gatewaySocket: socket,
          ),
        ),
      ),
    );
    await _pumpUntil(tester, () => socket.connectedSessionIds.length == 1);
    expect(find.text('A 的缓存回复'), findsOneWidget);

    selectedSession.value = sessionB;
    await tester.pump();
    expect(find.text('B 的缓存回复'), findsOneWidget);
    expect(find.text('A 的缓存回复'), findsNothing);
    await _pumpUntil(tester, () => socket.connectedSessionIds.length == 2);

    api.completeOldestEvents(
      sessionA.id,
      _eventPage(sessionA.id, '不应污染 B 的旧 A 回包'),
    );
    await tester.pump();
    expect(find.text('B 的缓存回复'), findsOneWidget);
    expect(find.text('不应污染 B 的旧 A 回包'), findsNothing);

    selectedSession.value = sessionA;
    await tester.pump();
    expect(find.text('A 的缓存回复'), findsOneWidget);
    expect(find.text('B 的缓存回复'), findsNothing);
    await _pumpUntil(tester, () => socket.connectedSessionIds.length == 3);
    expect(socket.connectedSessionIds, [sessionA.id, sessionB.id, sessionA.id]);

    api.completeAllEvents();
    await tester.pump();
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 2));
    expect(socket.disposeCount, 0);
    await socket.closeControllers();
  });
}

const _config = AuthConfig(
  baseUrl: 'https://gateway.example.com',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

RemoteSessionModel _session(String id) {
  return RemoteSessionModel(
    id: id,
    provider: 'codex',
    title: '共享连接测试',
    workspacePath: '/data/project',
    status: 'completed',
    command: 'codex',
    args: const [],
    prompt: '测试详情连接所有权',
    createdAt: '2026-09-29T00:00:00.000Z',
    lastUpdatedAt: '2026-09-29T00:01:00.000Z',
  );
}

void _seedHotSnapshot(RemoteSessionModel session, String text) {
  ServiceRegistry.sessionDetailCache.put(
    'socket-owner-space',
    session.id,
    SessionDetailCacheEntry(
      session: session,
      approvals: const [],
      inputRequests: const [],
      conversation: SessionConversationStoreSnapshot(
        messages: [
          ChatMessageModel(
            id: 'cached-${session.id}',
            type: 'assistant',
            text: text,
            timestamp: '2026-09-29T00:00:01.000Z',
            isComplete: true,
            assistantPhase: 'final_answer',
          ),
        ],
        projectionEvents: const [],
        timeline: AgentTimelinePage.empty,
        hasMoreOlderEvents: false,
        hasLoadedOlder: false,
        turnFileCounts: const {},
        turnFileChanges: const {},
      ),
      showRawEvents: false,
    ),
  );
}

SessionEventPage _eventPage(String sessionId, String text) {
  return SessionEventPage(
    events: [
      GatewayEvent(
        type: 'assistant-message',
        sessionId: sessionId,
        timestamp: '2026-09-29T00:00:02.000Z',
        payload: {'text': text, 'phase': 'final_answer'},
      ),
    ],
    hasMore: false,
    nextBefore: null,
  );
}

Future<void> _pumpUntil(WidgetTester tester, bool Function() condition) async {
  for (var attempt = 0; attempt < 30 && !condition(); attempt += 1) {
    await tester.pump(const Duration(milliseconds: 20));
  }
  expect(condition(), isTrue);
}

class _RecordingGatewaySocket extends GatewaySocket {
  final StreamController<GatewayEvent> _events =
      StreamController<GatewayEvent>.broadcast();
  final StreamController<bool> _connections =
      StreamController<bool>.broadcast();
  final List<String> connectedSessionIds = [];
  final List<String> disconnectedSessionIds = [];
  int disposeCount = 0;

  @override
  bool get isConnected => false;

  @override
  Stream<bool> get connectionState => _connections.stream;

  @override
  Stream<GatewayEvent> connect(
    AuthConfig config, {
    String? sessionId,
    bool? includeRaw,
    bool summaryOnly = false,
    String clientType = 'app',
  }) {
    connectedSessionIds.add(sessionId ?? '');
    return _events.stream;
  }

  @override
  Future<void> reconnect() async {}

  @override
  Future<void> disconnectSession(String sessionId) async {
    disconnectedSessionIds.add(sessionId);
  }

  @override
  Future<void> dispose() async {
    disposeCount += 1;
    await closeControllers();
  }

  Future<void> closeControllers() async {
    if (!_events.isClosed) {
      await _events.close();
    }
    if (!_connections.isClosed) {
      await _connections.close();
    }
  }
}

class _SwitchingGatewayApi extends GatewayApi {
  _SwitchingGatewayApi(this.sessions);

  final Map<String, RemoteSessionModel> sessions;
  final Map<String, List<Completer<SessionEventPage>>> _eventRequests = {};

  @override
  Future<RemoteSessionModel> fetchSession(
    AuthConfig config,
    String sessionId,
  ) async => sessions[sessionId]!;

  @override
  Future<List<ApprovalRequestModel>> fetchApprovals(
    AuthConfig config,
    String sessionId, {
    bool pendingOnly = false,
  }) async => const [];

  @override
  Future<List<InputRequestModel>> fetchInputRequests(
    AuthConfig config,
    String sessionId, {
    bool pendingOnly = false,
  }) async => const [];

  @override
  Future<List<ScheduleDraftModel>> fetchPendingScheduleDrafts(
    AuthConfig config,
    String sessionId, {
    int limit = 20,
  }) async => const [];

  @override
  Future<SessionEventPage> fetchSessionEventPage(
    AuthConfig config,
    String sessionId, {
    bool? includeRaw,
    int limit = 1200,
    String? before,
    String? after,
  }) {
    final completer = Completer<SessionEventPage>();
    _eventRequests.putIfAbsent(sessionId, () => []).add(completer);
    return completer.future;
  }

  @override
  Future<AgentTimelinePage> fetchSessionTimeline(
    AuthConfig config,
    String sessionId, {
    int limit = 200,
    String? cursor,
    int? afterSequence,
  }) async => AgentTimelinePage.empty;

  void completeOldestEvents(String sessionId, SessionEventPage page) {
    final requests = _eventRequests[sessionId]!;
    requests.firstWhere((item) => !item.isCompleted).complete(page);
  }

  void completeAllEvents() {
    for (final requests in _eventRequests.values) {
      for (final request in requests) {
        if (!request.isCompleted) {
          request.complete(
            const SessionEventPage(
              events: [],
              hasMore: false,
              nextBefore: null,
            ),
          );
        }
      }
    }
  }
}

class _SocketOwnershipGatewayApi extends GatewayApi {
  const _SocketOwnershipGatewayApi(this.session);

  final RemoteSessionModel session;

  @override
  Future<RemoteSessionModel> fetchSession(
    AuthConfig config,
    String sessionId,
  ) async => session;

  @override
  Future<List<ApprovalRequestModel>> fetchApprovals(
    AuthConfig config,
    String sessionId, {
    bool pendingOnly = false,
  }) async => const [];

  @override
  Future<List<InputRequestModel>> fetchInputRequests(
    AuthConfig config,
    String sessionId, {
    bool pendingOnly = false,
  }) async => const [];

  @override
  Future<List<ScheduleDraftModel>> fetchPendingScheduleDrafts(
    AuthConfig config,
    String sessionId, {
    int limit = 20,
  }) async => const [];

  @override
  Future<SessionEventPage> fetchSessionEventPage(
    AuthConfig config,
    String sessionId, {
    bool? includeRaw,
    int limit = 1200,
    String? before,
    String? after,
  }) async =>
      const SessionEventPage(events: [], hasMore: false, nextBefore: null);

  @override
  Future<AgentTimelinePage> fetchSessionTimeline(
    AuthConfig config,
    String sessionId, {
    int limit = 200,
    String? cursor,
    int? afterSequence,
  }) async => AgentTimelinePage.empty;
}
