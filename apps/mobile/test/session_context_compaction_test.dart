import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/agent_timeline_message_mapper.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';
import 'package:remote_vibecoding_mobile/services/session_context_compaction.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/system_event_card.dart';

const advisory =
    'Heads up: Long threads and multiple compactions can cause the model to be less accurate. Start a new thread when possible to keep threads small and targeted.';
const session = RemoteSessionModel(
  id: 's',
  provider: 'codex',
  title: '测试',
  workspacePath: '/workspace',
  status: 'running',
  command: '',
  args: [],
  canResume: true,
  resumeStatus: 'resumable',
  prompt: '继续',
  createdAt: '2026-10-22T03:00:00Z',
  lastUpdatedAt: '2026-10-22T04:00:00Z',
);
GatewayEvent output(String type, Map<String, dynamic> data, [int second = 0]) =>
    GatewayEvent(
      type: 'session-output',
      sessionId: 's',
      timestamp: '2026-10-22T04:00:0${second}Z',
      payload: {
        'eventType': type,
        'jsonPayload': {'threadId': 'th', 'turnId': 'turn', ...data},
      },
    );
final start = output('item/started', {
  'item': {'id': 'compact', 'type': 'contextCompaction'},
});
final done = output('item/completed', {
  'item': {'id': 'compact', 'type': 'contextCompaction'},
}, 2);

void main() {
  const mapper = SessionEventMessageMapper();
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));
  test('分批实时事件和完整回放得到一致状态，取消后迟到完成仍可校正', () {
    final events = [
      start,
      done,
      output('warning', {'message': advisory}, 3),
    ];
    var messages = mapper.buildMessages(session: session, events: const []);
    for (final event in events) {
      messages = mapper.applyEvent(currentMessages: messages, event: event);
    }
    expect(
      messages.last.text,
      mapper.buildMessages(session: session, events: events).last.text,
    );
    expect(messages, hasLength(2));
    final interrupted = mapper.buildMessages(
      session: session,
      events: [
        start,
        GatewayEvent(
          type: 'session-finished',
          sessionId: 's',
          timestamp: '2026-10-22T04:00:01Z',
          payload: const {
            'session': {'status': 'cancelled'},
          },
        ),
      ],
    );
    expect(interrupted[1].text, '上下文压缩已中断');
    final corrected = mapper.applyEvent(
      currentMessages: interrupted,
      event: done,
    );
    expect(corrected[1].text, '上下文已压缩');
  });
  for (final theme in [
    AppThemeFactory.professionalLight(),
    AppThemeFactory.warmPaper(),
    AppThemeFactory.developerDark(),
  ]) {
    testWidgets('压缩提示在主题 ${theme.brightness} 中沿用语义色、详情折叠且原位更新', (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      Future<void> show(String status) => tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: Scaffold(
            body: SystemEventCard(
              message: contextCompactionMessage(
                id: 'c',
                timestamp: start.timestamp,
                status: status,
                error: status == 'failed' ? 'upstream timeout' : null,
              ),
            ),
          ),
        ),
      );
      await show('running');
      final top = tester.getTopLeft(find.text('上下文'));
      expect(find.text('正在压缩上下文…'), findsOneWidget);
      final tokens = tester
          .element(find.byType(SystemEventCard))
          .appThemeTokens;
      expect(
        tester.widget<Text>(find.text('上下文')).style?.color,
        tokens.textSecondary,
      );
      expect(
        tester.widget<Icon>(find.byIcon(Icons.info_outline_rounded)).color,
        tokens.primary,
      );
      await show('completed');
      expect(tester.getTopLeft(find.text('上下文')), top);
      expect(find.text('上下文已压缩'), findsOneWidget);
      expect(find.text(contextCompactionNote), findsNothing);
      await tester.tap(find.text('上下文'));
      await tester.pump();
      expect(find.text(contextCompactionNote), findsOneWidget);
      await show('failed');
      expect(find.text('上下文压缩失败'), findsOneWidget);
      expect(
        tester.widget<Text>(find.text('上下文')).style?.color,
        tokens.textSecondary,
      );
      expect(
        tester.widget<Icon>(find.byIcon(Icons.error_outline_rounded)).color,
        tokens.danger,
      );
      expect(find.text('Error'), findsOneWidget);
      expect(find.text('upstream timeout'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
  test('压缩开始可见，完成原位更新，伴随警告不重复且重放不倒退', () {
    final running = mapper
        .buildMessages(session: session, events: [start])
        .last;
    expect(running.text, '正在压缩上下文…');
    expect(running.isComplete, isFalse);
    final messages = mapper.buildMessages(
      session: session,
      events: [
        start,
        done,
        output('warning', {'message': advisory}, 3),
        output('item/started', {
          'item': {'id': 'compact', 'type': 'contextCompaction'},
        }, 4),
      ],
    );
    expect(messages, hasLength(2));
    expect(messages.last.text, '上下文已压缩');
    expect(messages.last.isComplete, isTrue);
    expect(messages.last.timestamp, start.timestamp);
    expect(messages.last.details!.any((d) => d.body.contains('准确性')), isTrue);
  });
  test('缺少开始的旧历史正常显示，独立警告不冒充完成', () {
    expect(
      mapper.buildMessages(session: session, events: [done]).last.text,
      '上下文已压缩',
    );
    expect(
      mapper
          .buildMessages(
            session: session,
            events: [
              output('warning', {'message': advisory}),
            ],
          )
          .last
          .text,
      '对话较长，回答准确性可能下降',
    );
    expect(
      mapper
          .buildMessages(
            session: session,
            events: [
              output('error', {'message': advisory}),
            ],
          )
          .last
          .text,
      advisory,
    );
  });
  test('轮次结束缺少完成证据时显示中断', () {
    final messages = mapper.buildMessages(
      session: session,
      events: [
        start,
        output('turn/completed', {
          'turn': {'id': 'turn', 'status': 'failed'},
        }, 3),
      ],
    );
    expect(messages.last.text, '上下文压缩已中断');
    expect(messages.last.isComplete, isTrue);
    expect(messages.last.tag, isNot('error'));
  });
  test('Timeline 明确自动来源、失败详情和历史摘要均可读', () {
    const timeline = AgentTimelineMessageMapper();
    AgentTimelineItem item(Map<String, dynamic> fields) =>
        AgentTimelineItem.fromJson({
          'itemId': 'c',
          'sessionId': 's',
          'kind': 'compaction',
          'createdAt': start.timestamp,
          ...fields,
        });
    final automatic = timeline.mapTimelineItems([
      item({
        'status': 'completed',
        'trigger': 'auto',
        'summary': '上下文已压缩：180000 tokens → 40000 tokens',
      }),
    ]).single;
    expect(automatic.text, '上下文已自动压缩');
    expect(automatic.details!.any((d) => d.body.contains('180000')), isTrue);
    final failed = timeline.mapTimelineItems([
      item({
        'status': 'failed',
        'summary': 'failed',
        'error': 'upstream timeout',
      }),
    ]).single;
    expect(failed.text, '上下文压缩失败');
    expect(failed.tag, 'error');
    expect(failed.details!.any((d) => d.body == 'upstream timeout'), isTrue);
    expect(
      timeline
          .mapTimelineItems([
            item({'summary': '上下文已压缩'}),
          ])
          .single
          .text,
      '上下文已压缩',
    );
    AppText.setLocalePreset(AppLocalePreset.en);
    expect(
      timeline
          .mapTimelineItems([
            item({'status': 'running'}),
          ])
          .single
          .text,
      'Compacting context…',
    );
    expect(
      timeline
          .mapTimelineItems([
            item({'status': 'completed', 'trigger': 'auto'}),
          ])
          .single
          .text,
      'Context automatically compacted',
    );
  });
}
