import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/input_request.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/schedule_draft.dart';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:remote_vibecoding_mobile/models/workspace_file_reference.dart';
import 'package:remote_vibecoding_mobile/screens/session_detail_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_socket.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('顶部创建分支后切换新会话，输入框空白且不自动续问，来源可返回', (tester) async {
    final harness = await _mount(tester, 'latest');
    await tester.enterText(find.byType(TextField).first, '原聊天尚未发送的草稿');
    await _openActions(tester);
    await tester.tap(find.text('分支到新聊天'));
    await _pump(tester);
    expect(harness.api.requests, hasLength(1));
    expect(harness.api.requests.single.turnId, isNull);
    expect(find.text('正在创建分支'), findsOneWidget);
    harness.api.pending.single.complete(harness.branch);
    await _pump(tester);
    expect(harness.selected.value.id, harness.branch.id);
    expect(
      tester.widget<TextField>(find.byType(TextField).first).controller!.text,
      isEmpty,
    );
    expect(harness.api.continues, 0);
    expect(find.byKey(const ValueKey('session-branch-origin')), findsOneWidget);
    await _openActions(tester);
    await tester.tap(find.text('返回原聊天'));
    await _pump(tester);
    expect(harness.selected.value.id, harness.source.id);
    expect(harness.api.continues, 0);
    await _dispose(tester, harness);
  });

  testWidgets('回复菜单携带截止轮次，超时保留草稿并以同请求标识重试', (tester) async {
    final harness = await _mount(tester, 'retry');
    await tester.enterText(find.byType(TextField).first, '保留这条草稿');
    Future<void> branchHere() async {
      await tester.tap(find.byTooltip('消息操作'));
      await _pump(tester);
      await tester.tap(find.text('从这里分支'));
      await _pump(tester);
    }

    await branchHere();
    expect(harness.api.requests.single.turnId, 'turn-1');
    harness.api.pending.single.completeError(TimeoutException('创建超时'));
    await _pump(tester);
    expect(harness.selected.value.id, harness.source.id);
    expect(
      tester.widget<TextField>(find.byType(TextField).first).controller!.text,
      '保留这条草稿',
    );
    await branchHere();
    expect(harness.api.requests, hasLength(2));
    expect(
      harness.api.requests[0].requestId,
      harness.api.requests[1].requestId,
    );
    harness.api.pending.last.complete(harness.branch);
    await _pump(tester);
    expect(harness.selected.value.id, harness.branch.id);
    expect(harness.api.continues, 0);
    await _dispose(tester, harness);
  });

  testWidgets('正在执行的回复没有分支入口，旧回复仍可分支', (tester) async {
    final harness = await _mount(tester, 'running', running: true);
    // 最后一条回复即使先收到 final 文本，轮次仍在执行时也不可从此处分支。
    expect(find.byTooltip('消息操作'), findsOneWidget);
    await tester.tap(find.byTooltip('消息操作'));
    await _pump(tester);
    await tester.tap(find.text('从这里分支'));
    await _pump(tester);
    expect(harness.api.requests.single.turnId, 'turn-1');
    harness.api.pending.single.complete(harness.branch);
    await _pump(tester);
    await _dispose(tester, harness);
  });

  testWidgets('跨 Provider 手动选模型，取消不创建，降级摘录锁定旧轮次且能打开原聊天', (tester) async {
    final h = await _mount(tester, 'handoff', handoff: true);
    Future<void> choose({bool cancel = false}) async {
      await _openActions(tester);
      await tester.tap(find.text('分支到新聊天'));
      await _pump(tester);
      await tester.tap(find.text('沿用当前 Provider'));
      await _pump(tester);
      await tester.tap(find.text('Claude 工作配置').last);
      await _pump(tester);
      await tester.tap(find.text('Model A'));
      await _pump(tester);
      await tester.tap(find.text('Model B').last);
      await _pump(tester);
      await tester.tap(find.text(cancel ? '取消' : '创建分支'));
      await _pump(tester);
    }

    await choose(cancel: true);
    expect(h.api.requests, isEmpty);
    const failure = GatewayApiException(
      message: '整理不可用',
      code: 'handoff_summary_unavailable',
      lastTurnId: 'turn-1',
    );
    await choose();
    expect(h.api.requests.single.target, 'b');
    expect(h.api.requests.single.model, 'model-b');
    h.api.pending.last.completeError(failure);
    await _pump(tester);
    await tester.tap(find.text('取消'));
    await _pump(tester);
    expect(h.api.requests, hasLength(1));
    expect(h.selected.value.id, h.source.id);
    await choose();
    h.api.pending.last.completeError(failure);
    await _pump(tester);
    await tester.tap(find.text('使用对话摘录'));
    await _pump(tester);
    expect(h.api.requests, hasLength(3));
    expect(h.api.requests.last.excerpt, true);
    expect(h.api.requests.last.turnId, 'turn-1');
    expect(h.api.requests.last.model, 'model-b');
    h.api.pending.last.complete(h.branch);
    await _pump(tester);
    expect(h.selected.value.providerConfigId, 'b');
    await tester.tap(find.textContaining('分支自'));
    await _pump(tester);
    expect(h.selected.value.providerConfigId, 'a');
    expect(h.api.continues, 0);
    await _dispose(tester, h);
  });

  testWidgets('创建时切换聊天不抢回导航，来源删除后分支仍可阅读', (tester) async {
    final harness = await _mount(tester, 'switch');
    await _openActions(tester);
    await tester.tap(find.text('分支到新聊天'));
    await _pump(tester);
    final other = _session('other-switch');
    harness.api.sessions[other.id] = other;
    harness.selected.value = other;
    await _pump(tester);
    harness.api.pending.single.complete(harness.branch);
    await _pump(tester);
    expect(harness.selected.value.id, other.id);
    harness.selected.value = harness.branch;
    await _pump(tester);
    harness.api.sessions.remove(harness.source.id);
    await tester.tap(find.textContaining('分支自'));
    await _pump(tester);
    expect(harness.selected.value.id, harness.branch.id);
    expect(find.text('原聊天暂时无法打开，当前分支可以继续使用。'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await _dispose(tester, harness);
  });
}

Future<void> _openActions(WidgetTester tester) async {
  await tester.tap(find.byTooltip('更多操作'));
  await _pump(tester);
}

Future<void> _pump(WidgetTester tester) async {
  for (var i = 0; i < 5; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

typedef _Harness = ({
  _BranchApi api,
  RemoteSessionModel source,
  RemoteSessionModel branch,
  ValueNotifier<RemoteSessionModel> selected,
});

Future<_Harness> _mount(
  WidgetTester tester,
  String label, {
  bool running = false,
  bool handoff = false,
}) async {
  tester.view.physicalSize = const Size(390, 1000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final source = _session(
    'source-$label',
    running: running,
    binding: handoff ? 'a' : null,
  );
  final branch = _session(
    'branch-$label',
    sourceId: source.id,
    binding: handoff ? 'b' : null,
  );
  final api = _BranchApi({source.id: source, branch.id: branch});
  final selected = ValueNotifier(source);
  final socket = _SilentSocket();
  await tester.pumpWidget(
    MaterialApp(
      home: ValueListenableBuilder<RemoteSessionModel>(
        valueListenable: selected,
        builder: (context, session, child) => SessionDetailScreen(
          key: ValueKey(session.id),
          namespaceId: 'branch-test-$label',
          config: _config,
          initialSession: session,
          gatewayApi: api,
          agentProviderRepository: handoff
              ? AgentProviderRepository(api: api)
              : null,
          gatewaySocket: socket,
          onSessionChanged: (session) => api.sessions[session.id] = session,
          onOpenSessionId: (id) => selected.value = api.sessions[id]!,
        ),
      ),
    ),
  );
  await _pump(tester);
  return (api: api, source: source, branch: branch, selected: selected);
}

Future<void> _dispose(WidgetTester tester, _Harness harness) async {
  await tester.pumpWidget(const SizedBox.shrink());
  await tester.pump(const Duration(seconds: 4));
  harness.selected.dispose();
}

const _config = AuthConfig(
  baseUrl: 'https://gateway.example.com',
  username: 'tester',
  token: 'test-token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

RemoteSessionModel _session(
  String id, {
  String? sourceId,
  bool running = false,
  String? binding,
}) => RemoteSessionModel(
  id: id,
  provider: binding == 'b' ? 'claude-code' : 'codex',
  providerConfigId: binding,
  title: '原聊天',
  workspacePath: '/tmp',
  status: running ? 'running' : 'completed',
  command: 'codex',
  args: const [],
  prompt: '原任务',
  canResume: true,
  activeTurnId: running ? 'turn-2' : null,
  createdAt: '2026-10-14T00:00:00Z',
  lastUpdatedAt: '2026-10-14T00:00:01Z',
  forkedFromSessionId: sourceId,
  forkedFromTurnId: sourceId == null ? null : 'turn-1',
  forkedFromTitle: sourceId == null ? null : '原聊天',
);

class _BranchApi extends GatewayApi {
  _BranchApi(this.sessions);
  final Map<String, RemoteSessionModel> sessions;
  final requests =
      <
        ({
          String requestId,
          String? turnId,
          String? target,
          String? model,
          bool excerpt,
        })
      >[];
  final pending = <Completer<RemoteSessionModel>>[];
  int continues = 0;

  Map<String, dynamic> _catalog(String id) => {
    'id': id,
    'providerConfigId': id,
    'provider': id == 'a' ? 'codex' : 'claude-code',
    'type': id == 'a' ? 'codex' : 'claude-code',
    'enabled': true,
    'label': id == 'a' ? 'Codex' : 'Claude 工作配置',
    'defaultModel': 'model-a',
    'models': [
      {'id': 'model-a', 'label': 'Model A'},
      {'id': 'model-b', 'label': 'Model B'},
    ],
    'capabilities': {
      'sessionTypes': ['development'],
      'actions': {'continue': true, 'fork': id == 'a', 'handoff': true},
    },
  };

  @override
  Future<List<AgentProviderConfigModel>> fetchProviders(
    AuthConfig config,
  ) async => [
    for (final id in ['a', 'b'])
      AgentProviderConfigModel.fromJson({
        ..._catalog(id),
        'models': ['model-a', 'model-b'],
      }),
  ];

  @override
  Future<RuntimeModelCatalogModel> fetchRuntimeModels(
    AuthConfig config,
  ) async => RuntimeModelCatalogModel.fromJson({
    'providers': sessions.values.any((s) => s.providerConfigId != null)
        ? [_catalog('a'), _catalog('b')]
        : [],
  });

  @override
  Future<RemoteSessionModel> branchSession(
    AuthConfig config, {
    required String sessionId,
    required String requestId,
    String? lastTurnId,
    String? targetProviderConfigId,
    String? model,
    bool useExcerpt = false,
  }) {
    requests.add((
      requestId: requestId,
      turnId: lastTurnId,
      target: targetProviderConfigId,
      model: model,
      excerpt: useExcerpt,
    ));
    final completer = Completer<RemoteSessionModel>();
    pending.add(completer);
    return completer.future;
  }

  @override
  Future<RemoteSessionModel> continueSession(
    AuthConfig config, {
    required String sessionId,
    required String prompt,
    List<SessionAttachmentModel> attachments = const [],
    List<WorkspaceFileReferenceModel> workspaceFileRefs = const [],
    String? model,
    String? reasoningEffort,
    String? serviceTier,
    String? permissionMode,
  }) async {
    continues++;
    return sessions[sessionId]!;
  }

  @override
  Future<RemoteSessionModel> fetchSession(
    AuthConfig config,
    String sessionId,
  ) async => sessions[sessionId] ?? (throw Exception('原聊天已删除'));
  @override
  Future<List<ApprovalRequestModel>> fetchApprovals(
    AuthConfig config,
    String sessionId, {
    bool pendingOnly = false,
  }) async => [];
  @override
  Future<List<InputRequestModel>> fetchInputRequests(
    AuthConfig config,
    String sessionId, {
    bool pendingOnly = false,
  }) async => [];
  @override
  Future<List<ScheduleDraftModel>> fetchPendingScheduleDrafts(
    AuthConfig config,
    String sessionId, {
    int limit = 20,
  }) async => [];
  @override
  Future<AgentTimelinePage> fetchSessionTimeline(
    AuthConfig config,
    String sessionId, {
    int limit = 200,
    String? cursor,
    int? afterSequence,
  }) async => AgentTimelinePage.empty;
  @override
  Future<SessionEventPage> fetchSessionEventPage(
    AuthConfig config,
    String sessionId, {
    bool? includeRaw,
    int limit = 1200,
    String? before,
    String? after,
  }) async => SessionEventPage(
    events: [
      for (final turn in [
        'turn-1',
        if (sessions[sessionId]?.hasActiveTurn == true) 'turn-2',
      ]) ...[
        GatewayEvent(
          type: 'session-user-input',
          sessionId: sessionId,
          timestamp: '2026-10-14T00:00:0${turn == 'turn-1' ? 0 : 3}Z',
          payload: {'prompt': '任务 $turn'},
        ),
        GatewayEvent(
          type: 'session-output',
          sessionId: sessionId,
          timestamp: '2026-10-14T00:00:0${turn == 'turn-1' ? 1 : 4}Z',
          payload: {
            'eventType': 'item/completed',
            'stream': 'event',
            'jsonPayload': {
              'turnId': turn,
              'item': {
                'id': 'reply-$turn',
                'type': 'agentMessage',
                'text': '这一轮的回复 $turn',
                'phase': 'final_answer',
              },
            },
          },
        ),
        if (turn == 'turn-1')
          GatewayEvent(
            type: 'session-output',
            sessionId: sessionId,
            timestamp: '2026-10-14T00:00:02Z',
            payload: {
              'eventType': 'turn/completed',
              'stream': 'event',
              'jsonPayload': {
                'turn': {'id': turn, 'status': 'completed'},
              },
            },
          ),
      ],
    ],
    hasMore: false,
    nextBefore: null,
  );
}

class _SilentSocket extends GatewaySocket {
  @override
  bool get isConnected => false;
  @override
  Stream<bool> get connectionState => const Stream.empty();
  @override
  Stream<GatewayEvent> connect(
    AuthConfig config, {
    String? sessionId,
    bool? includeRaw,
    bool summaryOnly = false,
    String clientType = 'app',
  }) => const Stream.empty();
  @override
  Future<void> reconnect() async {}
  @override
  Future<void> disconnectSession(String sessionId) async {}
}
