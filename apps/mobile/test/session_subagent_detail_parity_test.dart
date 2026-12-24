import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_event_page.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';
import 'package:remote_vibecoding_mobile/widgets/session_subagent_detail_sheet.dart';

const agent = SessionSubagentModel(
  id: 'a',
  name: '检查',
  status: 'completed',
  threadId: 'child',
  updatedAt: '2026-10-31T00:00:00Z',
);
const config = AuthConfig(
  baseUrl: 'https://example.com',
  username: 'test',
  token: 'test',
);
GatewayEvent event(int index) => GatewayEvent(
  type: 'session-subagent-output',
  sessionId: 'parent',
  timestamp: DateTime.utc(
    2026,
    10,
    31,
  ).add(Duration(seconds: index)).toIso8601String(),
  payload: {
    'threadId': 'child',
    'eventType': 'item/completed',
    'jsonPayload': {
      'turnId': 'turn',
      'item': {'type': 'agentMessage', 'id': 'm$index', 'text': '记录$index'},
    },
  },
);
Widget app(GatewayApi api, {Stream<GatewayEvent>? live}) => MaterialApp(
  home: Scaffold(
    body: SessionSubagentDetailSheet(
      config: config,
      sessionId: 'parent',
      namespaceId: 'space',
      agent: agent,
      gatewayApi: api,
      liveEvents: live,
    ),
  ),
);

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    binding.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
  });
  tearDown(
    () => binding.platformDispatcher.clearAccessibilityFeaturesTestValue(),
  );
  for (final width in [320.0, 360.0, 430.0]) {
    for (final scale in [1.0, 1.3, 2.0]) {
      for (final dark in [false, true]) {
        testWidgets('详情停止实时pending及窄屏 $width/$scale/$dark', (tester) async {
          tester.view.physicalSize = Size(width, 640);
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.resetPhysicalSize);
          addTearDown(tester.view.resetDevicePixelRatio);
          final pending = ValueNotifier(false);
          addTearDown(pending.dispose);
          List<String>? stopped;
          final api = EmptyPage();
          await tester.pumpWidget(
            MaterialApp(
              theme: ThemeData(
                brightness: dark ? Brightness.dark : Brightness.light,
              ),
              builder: (context, child) => MediaQuery(
                data: MediaQuery.of(context).copyWith(
                  textScaler: TextScaler.linear(scale),
                  disableAnimations: true,
                ),
                child: child!,
              ),
              home: Scaffold(
                body: SessionSubagentDetailSheet(
                  config: config,
                  sessionId: 'parent',
                  namespaceId: 'space',
                  agent: agent.copyWith(status: 'running'),
                  gatewayApi: api,
                  stopListenable: pending,
                  stopStatus: (_) => pending.value ? 'pending' : 'ready',
                  onStop: (ids) {
                    stopped = ids;
                    pending.value = true;
                  },
                ),
              ),
            ),
          );
          final stopFinder = find.byTooltip('停止');
          final stop = tester.widget<IconButton>(
            find.ancestor(of: stopFinder, matching: find.byType(IconButton)),
          );
          expect(
            stop.color,
            Theme.of(tester.element(stopFinder)).colorScheme.error,
          );
          expect(
            tester.getSize(stopFinder).shortestSide,
            greaterThanOrEqualTo(44),
          );
          await tester.tap(stopFinder);
          await tester.pump();
          expect(stopped, ['child']);
          expect(
            tester
                .widget<IconButton>(
                  find.ancestor(
                    of: find.byTooltip('正在停止'),
                    matching: find.byType(IconButton),
                  ),
                )
                .onPressed,
            isNull,
          );
          expect(tester.takeException(), isNull);
          api.complete();
          await tester.pumpAndSettle();
          expect(find.byTooltip('正在停止'), findsNothing);
          expect(tester.takeException(), isNull);
        });
      }
    }
  }

  testWidgets('超过500记录后旧页确实可见，终态任务仍能回最新', (tester) async {
    final api = Pages();
    await tester.pumpWidget(app(api));
    await tester.pumpAndSettle();
    final list = find.byType(ListView);
    // 逐页加载到超过 500 条，并确认真正显示最早页而不只是游标变化。
    for (var i = 0; i < 6; i++) {
      final scrollable = tester.state<ScrollableState>(
        find.descendant(of: list, matching: find.byType(Scrollable)).first,
      );
      scrollable.position.jumpTo(1);
      await tester.pumpAndSettle();
    }
    final scrollable = tester.state<ScrollableState>(
      find.descendant(of: list, matching: find.byType(Scrollable)).first,
    );
    scrollable.position.jumpTo(0);
    await tester.pumpAndSettle();
    expect(api.beforeCursors.length, greaterThanOrEqualTo(5));
    expect(find.text('记录0'), findsOneWidget);
    final jumpLatest = find.byTooltip('回到最新');
    expect(jumpLatest, findsOneWidget);
    expect(tester.getSize(jumpLatest).width, greaterThanOrEqualTo(44));
    expect(tester.getSize(jumpLatest).height, greaterThanOrEqualTo(44));
    await tester.tap(jumpLatest);
    await tester.pumpAndSettle();
    expect(find.text('记录719'), findsOneWidget);
    expect(find.byTooltip('回到最新'), findsNothing);
  });

  testWidgets('独立状态快照更新错误空态，旧历史响应不会覆盖新状态', (tester) async {
    final live = StreamController<GatewayEvent>.broadcast();
    addTearDown(live.close);
    final api = EmptyPage();
    await tester.pumpWidget(app(api, live: live.stream));
    live.add(
      const GatewayEvent(
        type: 'session-subagents-updated',
        sessionId: 'parent',
        timestamp: '2026-10-31T01:00:00Z',
        payload: {
          'agents': [
            {
              'id': 'a',
              'name': '检查',
              'threadId': 'child',
              'status': 'failed',
              'error': '文件无法访问',
              'updatedAt': '2026-10-31T01:00:00Z',
            },
          ],
        },
      ),
    );
    await tester.pump();
    api.complete();
    await tester.pumpAndSettle();
    expect(find.text('失败'), findsOneWidget);
    expect(find.text('文件无法访问'), findsOneWidget);
  });

  test('结构化工具和文字快照复用主映射，全文替换而不是增量重复', () {
    const mapper = SessionEventMessageMapper();
    GatewayEvent snapshot(String kind, String text, String status) =>
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-10-31T00:00:00Z',
          payload: {
            'eventType': 'item/completed',
            'jsonPayload': {
              'sourceProvider': 'claude-code',
              'item': {
                'type': 'agentMessage',
                'id': 'm',
                'timelineItem': {
                  'itemId': 'm',
                  'sessionId': 'child',
                  'turnId': 'turn',
                  'kind': kind,
                  'text': text,
                  'status': status,
                  'createdAt': '2026-10-31T00:00:00Z',
                },
              },
            },
          },
        );
    final initial = mapper.applyEvent(
      currentMessages: [],
      event: snapshot('assistant-message', '开头', 'streaming'),
    );
    final done = mapper.applyEvent(
      currentMessages: initial,
      event: snapshot('assistant-message', '开头和完整结果', 'completed'),
    );
    expect(done.length, 1);
    expect(done.single.text, '开头和完整结果');
    expect(done.single.isComplete, isTrue);
    final reasoning = mapper.applyEvent(
      currentMessages: [],
      event: snapshot('reasoning', '可见推理摘要', 'completed'),
    );
    expect(
      reasoning.single.details!.any((detail) => detail.body.contains('可见推理摘要')),
      isTrue,
    );
  });
}

class Pages extends GatewayApi {
  final beforeCursors = <String>[];
  @override
  Future<SessionSubagentEventPage> fetchSessionSubagentEventPage(
    AuthConfig config, {
    required String sessionId,
    required String threadId,
    int limit = 120,
    String? before,
    String? after,
  }) async {
    if (before != null) beforeCursors.add(before);
    final end = before == null ? 720 : int.parse(before);
    final start = (end - limit).clamp(0, 720);
    return SessionSubagentEventPage(
      agent: agent,
      events: [for (var i = start; i < end; i++) event(i)],
      hasMore: start > 0,
      nextBefore: '$start',
      nextAfter: null,
    );
  }
}

class EmptyPage extends GatewayApi {
  final completer = Completer<SessionSubagentEventPage>();
  void complete() => completer.complete(
    const SessionSubagentEventPage(
      agent: agent,
      events: [],
      hasMore: false,
      nextBefore: null,
      nextAfter: null,
    ),
  );
  @override
  Future<SessionSubagentEventPage> fetchSessionSubagentEventPage(
    AuthConfig config, {
    required String sessionId,
    required String threadId,
    int limit = 120,
    String? before,
    String? after,
  }) => completer.future;
}
