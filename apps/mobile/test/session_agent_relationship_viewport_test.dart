import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_render_row.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_event_page.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_position_controller.dart';
import 'package:remote_vibecoding_mobile/services/session_subagent_stop_controller.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_conversation_viewport.dart';
import 'package:remote_vibecoding_mobile/widgets/session_agent_relationship_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/session_subagent_floating_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/session_subagent_detail_sheet.dart';
import 'session_agent_relationship_projection_test.dart' show header, launch;

const config = AuthConfig(
  baseUrl: 'http://fixture.invalid',
  token: '',
  username: '',
);
const task = SessionSubagentModel(
  id: 'a',
  name: 'explorer',
  task: '检查历史轮次任务',
  status: 'running',
  parentTurnId: 'old',
  threadId: 'a',
  updatedAt: '',
);
const snapshot = SessionSubagentSnapshotModel(
  sessionId: 's',
  threadId: 'parent',
  agents: [task],
  updatedAt: '',
);

SessionSubagentModel fixtureTask({
  required String id,
  required String name,
  String? threadId,
  String parentTurnId = 'old',
  String? originToolCallId,
  String status = 'running',
  String? result,
}) => SessionSubagentModel(
  id: id,
  name: name,
  threadId: threadId ?? id,
  parentTurnId: parentTurnId,
  originToolCallId: originToolCallId,
  status: status,
  result: result,
  updatedAt: '',
  task: '检查历史轮次任务',
);

SessionSubagentSnapshotModel snapshotOf(List<SessionSubagentModel> agents) =>
    SessionSubagentSnapshotModel(
      sessionId: 's',
      threadId: 'parent',
      agents: agents,
      updatedAt: '',
    );

class FixtureApi extends GatewayApi {
  FixtureApi([this.agents = const [task]]);
  final List<SessionSubagentModel> agents;
  final fetchedThreads = <String>[];

  @override
  Future<SessionSubagentEventPage> fetchSessionSubagentEventPage(
    AuthConfig config, {
    required String sessionId,
    required String threadId,
    int limit = 120,
    String? before,
    String? after,
  }) async {
    fetchedThreads.add(threadId);
    return SessionSubagentEventPage(
      agent: agents.firstWhere((agent) => agent.threadId == threadId),
      events: const [],
      hasMore: false,
      nextBefore: null,
      nextAfter: null,
    );
  }
}

List<SessionConversationRenderRow> filler(int count) => [
  for (var i = 0; i < count; i++)
    SessionConversationMessageRow(
      id: 'message:$i',
      message: ChatMessageModel(
        id: '$i',
        type: 'user',
        text: '后续轮次消息 $i',
        timestamp: '',
        isComplete: true,
      ),
    ),
];

Widget fixture({
  required SessionConversationPositionController position,
  required SessionSubagentStopController stop,
  required List<SessionConversationRenderRow> rows,
  SessionSubagentSnapshotModel latest = snapshot,
  SessionSubagentSnapshotModel? display,
  GatewayApi? api,
}) => MaterialApp(
  builder: (context, child) => MediaQuery(
    data: MediaQuery.of(context).copyWith(disableAnimations: true),
    child: child!,
  ),
  home: Scaffold(
    body: SessionConversationViewport(
      conversationRows: rows,
      subagentSnapshot: latest,
      displaySubagentSnapshot: display,
      subagentStopController: stop,
      gatewayApi: api ?? FixtureApi(),
      canLoadOlderEvents: false,
      loadingOlderEvents: false,
      hasMoreOlderEvents: false,
      hasLoadedOlderEvents: true,
      onLoadOlderEvents: () async {},
      onTopRefresh: () async {},
      positionController: position,
      messageListTopPadding: 0,
      onToggleStageProcess: (_) {},
      isTurnFileListExpanded: (_) => false,
      onToggleTurnFileList: (_) {},
      onOpenTurnFile: (_) {},
      onReviewAllFiles: () {},
      gatewayConfig: config,
      namespaceId: 'test',
      sessionId: 's',
      planSnapshot: null,
      planPanelCollapsed: true,
      onTogglePlanCollapsed: () {},
    ),
    bottomNavigationBar: SessionSubagentFloatingPanel(
      snapshot: display ?? latest,
      onRevealAgent: (agent) => position.revealAgent?.call(agent.id),
    ),
  ),
);

Future<void> openDirectory(WidgetTester tester) async {
  await tester.tap(find.byKey(const ValueKey('subagent-directory-toggle')));
  await tester.pumpAndSettle();
}

Future<void> closeDetail(WidgetTester tester) async {
  Navigator.of(tester.element(find.byType(SessionSubagentDetailSheet))).pop();
  await tester.pumpAndSettle();
}

Finder panelWith(String id) => find.byWidgetPredicate(
  (widget) =>
      widget is SessionAgentRelationshipPanel &&
      widget.agents.any((agent) => agent.id == id),
);

void main() {
  testWidgets('视口更换定位和停止控制器后解绑旧回调，释放时保留外部控制器', (tester) async {
    final first = SessionConversationPositionController();
    final second = SessionConversationPositionController();
    SessionSubagentStopController stop() => SessionSubagentStopController(
      load: (_) async => {},
      send: (_, _) async => {},
    );
    final oldStop = stop(), newStop = stop();
    try {
      await tester.pumpWidget(
        fixture(position: first, stop: oldStop, rows: filler(2)),
      );
      expect(first.revealAgent, isNotNull);
      await tester.pumpWidget(
        fixture(position: second, stop: newStop, rows: filler(2)),
      );
      expect(first.revealAgent, isNull);
      expect(first.revealAgentRelationships, isNull);
      expect(second.revealAgent, isNotNull);
      await tester.pumpWidget(const SizedBox());
      expect(second.revealAgent, isNull);
      expect(second.revealAgentRelationships, isNull);
      for (final item in [oldStop, newStop]) {
        void listener() {}
        item.addListener(listener);
        item.removeListener(listener);
      }
    } finally {
      // 外部控制器的轮询由注入方在测试时钟退出前停止。
      for (final item in [first, second, oldStop, newStop]) {
        item.dispose();
      }
    }
  });

  testWidgets('目录定位未挂载历史面板、折叠保留、详情与停止确认', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final position = SessionConversationPositionController();
    final sent = <List<String>>[];
    final stop = SessionSubagentStopController(
      load: (_) async => {'a': ''},
      send: (_, ids) async {
        sent.add(ids);
        return {'a': 'requested'};
      },
    );
    final rows = [
      header('old', 'first'),
      header('old', 'last'),
      ...filler(150),
    ];
    final api = FixtureApi();
    Widget app() =>
        fixture(position: position, stop: stop, rows: rows, api: api);
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    expect(find.byType(SessionAgentRelationshipPanel), findsNothing);
    await openDirectory(tester);
    expect(find.byType(SessionAgentRelationshipPanel), findsNothing);
    await tester.tap(find.byKey(const ValueKey('a')));
    await tester.pumpAndSettle();
    expect(position.followingLatest, isFalse);
    expect(tester.getTopLeft(panelWith('a')).dy, lessThan(80));
    // 选择头像后目录收起，关系卡保留自己的折叠状态。
    await tester.tap(find.text('本轮 Agent 任务 · 1'));
    await tester.pumpAndSettle();
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    expect(
      tester.widget<SessionAgentRelationshipPanel>(panelWith('a')).expanded,
      isFalse,
    );
    await openDirectory(tester);
    await tester.tap(find.byKey(const ValueKey('a')));
    await tester.pumpAndSettle();
    expect(
      tester.widget<SessionAgentRelationshipPanel>(panelWith('a')).expanded,
      isTrue,
    );
    await tester.tap(find.byTooltip('查看流水'));
    await tester.pumpAndSettle();
    expect(find.byType(SessionSubagentDetailSheet), findsOneWidget);
    expect(api.fetchedThreads, ['a']);
    // 详情停止使用viewport共用控制器，确认框出现时就已pending。
    await tester.tap(find.byTooltip('停止').last);
    await tester.pumpAndSettle();
    expect(find.text('只停止所选子 Agent，主会话将继续运行。'), findsOneWidget);
    expect(stop.status('a'), 'pending');
    final sheet = find.byType(SessionSubagentDetailSheet, skipOffstage: false);
    final pendingButton = find.descendant(
      of: sheet,
      matching: find.byWidgetPredicate(
        (widget) => widget is IconButton && widget.tooltip == '正在停止',
        skipOffstage: false,
      ),
    );
    expect(pendingButton, findsOneWidget);
    expect(tester.widget<IconButton>(pendingButton).onPressed, isNull);
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(sent, isEmpty);
    expect(stop.status('a'), 'ready');
    expect(
      find.descendant(
        of: find.byType(SessionSubagentDetailSheet),
        matching: find.byTooltip('停止'),
      ),
      findsOneWidget,
    );
    await closeDetail(tester);
    await tester.tap(find.byTooltip('停止全部子 Agent'));
    await tester.pumpAndSettle();
    await tester.tap(
      find.descendant(of: find.byType(AlertDialog), matching: find.text('停止')),
    );
    await tester.pump();
    expect(sent, [
      ['a'],
    ]);
    expect(find.byTooltip('正在停止'), findsNWidgets(2));
    expect(tester.takeException(), isNull);
    // 停止回执的顶部提示按产品周期关闭，避免测试结束遗留全局计时器。
    await tester.pump(const Duration(seconds: 3));
    await tester.pumpWidget(const SizedBox.shrink());
    stop.dispose();
    position.dispose();
  });

  testWidgets('目录按id精确定位完成组并同时展开组与完成项', (tester) async {
    final position = SessionConversationPositionController();
    final stop = SessionSubagentStopController(
      load: (_) async => {},
      send: (_, _) async => {},
    );
    final first = fixtureTask(
      id: 'first',
      name: '第一个任务',
      originToolCallId: 'one',
    );
    final done = fixtureTask(
      id: 'done',
      name: '完成目标',
      threadId: 'done',
      originToolCallId: 'two',
      status: 'completed',
      result: '目标完成结果',
    );
    final display = snapshotOf([first, done]);
    final rows = [launch('old', 'one'), ...filler(100), launch('old', 'two')];
    await tester.pumpWidget(
      fixture(
        position: position,
        stop: stop,
        rows: rows,
        latest: snapshotOf([]),
        display: display,
      ),
    );
    await tester.pumpAndSettle();
    // 同轮第二次派发已不再生成尾卡，首次派发的关系卡起初在屏外。
    expect(panelWith('done'), findsNothing);
    await openDirectory(tester);
    await tester.tap(find.byKey(const ValueKey('first')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Agent 任务 · 2'));
    await tester.pumpAndSettle();
    expect(
      tester.widget<SessionAgentRelationshipPanel>(panelWith('done')).expanded,
      isFalse,
    );
    await openDirectory(tester);
    await tester.tap(find.byKey(const ValueKey('done')));
    await tester.pumpAndSettle();
    final panel = tester.widget<SessionAgentRelationshipPanel>(
      panelWith('done'),
    );
    expect(panel.expanded, isTrue);
    expect(panel.showCompleted, isTrue);
    expect(panel.agents.map((a) => a.id), ['first', 'done']);
    expect(tester.getTopLeft(panelWith('done')).dy, lessThan(80));
    expect(find.byType(SessionSubagentDetailSheet), findsNothing);
    expect(
      find.descendant(of: panelWith('done'), matching: find.text('目标完成结果')),
      findsOneWidget,
    );
    expect(position.followingLatest, isFalse);
    await tester.pumpWidget(const SizedBox.shrink());
    stop.dispose();
    position.dispose();
  });

  testWidgets('无可信锚点不插尾卡，目录条目仍打开精确详情', (tester) async {
    final position = SessionConversationPositionController();
    final stop = SessionSubagentStopController(
      load: (_) async => {},
      send: (_, _) async => {},
    );
    final orphan = fixtureTask(
      id: 'orphan',
      name: '无锚任务',
      threadId: 'orphan',
      parentTurnId: 'unloaded-parent',
      originToolCallId: 'unloaded-call',
    );
    final api = FixtureApi([orphan]);
    await tester.pumpWidget(
      fixture(
        position: position,
        stop: stop,
        rows: filler(5),
        latest: snapshotOf([]),
        display: snapshotOf([orphan]),
        api: api,
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(SessionAgentRelationshipPanel), findsNothing);
    await openDirectory(tester);
    await tester.tap(find.byKey(const ValueKey('orphan')));
    await tester.pumpAndSettle();
    expect(find.byType(SessionAgentRelationshipPanel), findsNothing);
    expect(
      tester
          .widget<SessionSubagentDetailSheet>(
            find.byType(SessionSubagentDetailSheet),
          )
          .agent
          .id,
      'orphan',
    );
    expect(api.fetchedThreads, ['orphan']);
    await closeDetail(tester);
    expect(find.byType(SessionAgentRelationshipPanel), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    stop.dispose();
    position.dispose();
  });

  for (final count in [25, 200]) {
    testWidgets('display$count完整展示与latest20停止范围隔离', (tester) async {
      final position = SessionConversationPositionController();
      final agents = List.generate(
        count,
        (i) => fixtureTask(
          id: 'a$i',
          name: '任务$i',
          threadId: 'a$i',
          status: 'pending',
        ),
      );
      final stop = SessionSubagentStopController(
        // 即便服务端错误返回历史任务能力，也只能停止最新活动快照内的20项。
        load: (_) async => {for (final agent in agents) agent.threadId!: ''},
        send: (_, _) async => {},
      );
      await tester.pumpWidget(
        fixture(
          position: position,
          stop: stop,
          rows: [header('old', 'first')],
          latest: snapshotOf(agents.take(20).toList()),
          display: snapshotOf(agents),
        ),
      );
      await tester.pumpAndSettle();
      position.revealAgent?.call('a${count - 1}');
      await tester.pumpAndSettle();
      final panel = tester.widget<SessionAgentRelationshipPanel>(
        panelWith('a${count - 1}'),
      );
      expect(panel.agents.length, count);
      expect(stop.status('a0'), 'ready');
      expect(stop.status('a19'), 'ready');
      expect(stop.status('a20'), isNull);
      expect(stop.status('a${count - 1}'), isNull);
      expect(panel.stopStatus('a${count - 1}'), isNull);
      await openDirectory(tester);
      final list = find.descendant(
        of: find.byType(SessionSubagentFloatingPanel),
        matching: find.byType(ListView),
      );
      expect(
        (tester.widget<ListView>(list).childrenDelegate
                as SliverChildBuilderDelegate)
            .childCount,
        count,
      );
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      stop.dispose();
      position.dispose();
    });
  }

  testWidgets('更换position controller及viewport销毁清理两种定位回调', (tester) async {
    final old = SessionConversationPositionController();
    final next = SessionConversationPositionController();
    final stop = SessionSubagentStopController(
      load: (_) async => {},
      send: (_, _) async => {},
    );
    final rows = [header('old', 'first')];
    await tester.pumpWidget(fixture(position: old, stop: stop, rows: rows));
    await tester.pumpAndSettle();
    expect(old.revealAgent, isNotNull);
    expect(old.revealAgentRelationships, isNotNull);
    await tester.pumpWidget(fixture(position: next, stop: stop, rows: rows));
    await tester.pumpAndSettle();
    expect(old.revealAgent, isNull);
    expect(old.revealAgentRelationships, isNull);
    expect(next.revealAgent, isNotNull);
    expect(next.revealAgentRelationships, isNotNull);
    next.revealAgent?.call('a');
    await tester.pumpAndSettle();
    expect(panelWith('a'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
    expect(next.revealAgent, isNull);
    expect(next.revealAgentRelationships, isNull);
    expect(tester.takeException(), isNull);
    stop.dispose();
    old.dispose();
    next.dispose();
  });
}
