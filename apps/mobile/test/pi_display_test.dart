import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';
import 'package:remote_vibecoding_mobile/widgets/system_event_card.dart';
import 'package:remote_vibecoding_mobile/widgets/pi_historical_diff.dart';
import 'package:remote_vibecoding_mobile/widgets/code_document_view.dart';
import 'support/code_reader_test_support.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_turn_grouper.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';

const session = RemoteSessionModel(
  id: 's',
  provider: 'pi-agent',
  title: 'Pi',
  workspacePath: '/synthetic',
  status: 'completed',
  command: 'pi',
  args: [],
  prompt: 'test',
  createdAt: '2026-10-28T00:00:00Z',
  lastUpdatedAt: '2026-10-28T00:01:00Z',
);
GatewayEvent output(
  String eventType,
  Map<String, dynamic> data, {
  String chunk = '',
}) => GatewayEvent(
  type: 'session-output',
  sessionId: 's',
  timestamp: '2026-10-28T00:00:01Z',
  payload: {'eventType': eventType, 'jsonPayload': data, 'chunk': chunk},
);

void main() {
  const mapper = SessionEventMessageMapper();
  test('Pi 回复长预览保留完整内容引用，思考正文进入可展开详情', () {
    final messages = mapper.buildMessages(
      session: session,
      events: [
        output('item/agentMessage/delta', {
          'itemId': 'm',
          'turnId': 't',
        }, chunk: 'A' * 32768),
        output('item/completed', {
          'turnId': 't',
          'item': {
            'id': 'm',
            'type': 'agentMessage',
            'text': 'A' * 32768,
            'textTruncated': true,
            'textContent': {'contentRef': 'answer'},
          },
        }),
        output('item/reasoning/textDelta', {
          'itemId': 'm',
          'turnId': 't',
        }, chunk: '思考步骤' * 200),
        output('item/reasoning/completed', {
          'itemId': 'm',
          'turnId': 't',
          'text': '最终思考',
          'status': 'completed',
          'textTruncated': true,
          'textContent': {'contentRef': 'thinking'},
        }),
      ],
    );
    final answer = messages.singleWhere((m) => m.isAssistant);
    expect(answer.text.length, 32768);
    expect(answer.contentRef, 'answer');
    expect(answer.isTextTruncated, isTrue);
    final thinking = messages.singleWhere(
      (m) => m.eventType == 'item/reasoning/completed',
    );
    expect(thinking.text, '思考完成');
    expect(thinking.details!.first.body, '最终思考');
    expect(thinking.details!.first.contentRef, 'thinking');
  });

  test('Pi 旧历史失败和取消轮次在后续成功后保留原状态', () {
    for (final status in ['failed', 'cancelled']) {
      GatewayEvent user(int n) => GatewayEvent(
        type: 'session-user-input',
        sessionId: 's',
        timestamp: '2026-10-28T00:00:0${n * 2}Z',
        payload: {'prompt': '第$n轮'},
      );
      GatewayEvent answer(int n) => GatewayEvent(
        type: 'session-output',
        sessionId: 's',
        timestamp: '2026-10-28T00:00:0${n * 2}Z',
        payload: {
          'eventType': 'item/completed',
          'jsonPayload': {
            'turnId': 't$n',
            'item': {'id': 'm$n', 'type': 'agentMessage', 'text': '回复$n'},
          },
        },
      );
      GatewayEvent finish(int n, String status) => GatewayEvent(
        type: 'session-finished',
        sessionId: 's',
        timestamp: '2026-10-28T00:00:0${n * 2 + 1}Z',
        payload: {
          'session': {'provider': 'pi-agent', 'status': status},
        },
      );
      final events = [
        user(1),
        answer(1),
        finish(1, status),
        user(2),
        answer(2),
        finish(2, 'completed'),
      ];
      final turns = const SessionConversationTurnGrouper()
          .group(
            messages: mapper.applyEvents(currentMessages: [], events: events),
            events: events,
            sessionStatus: 'completed',
            now: DateTime.utc(2026, 10, 28, 0, 1),
          )
          .whereType<SessionConversationTurnEntry>()
          .toList();
      expect(turns.map((t) => t.status).toList(), [
        status == 'failed'
            ? SessionConversationTurnStatus.failed
            : SessionConversationTurnStatus.cancelled,
        SessionConversationTurnStatus.completed,
      ]);
    }
  });

  test('Pi 结束事件收尾已加载的工具、输入、重试和思考，保留详情', () {
    final pending = mapper.buildMessages(
      session: session,
      events: [
        output('pi-agent/toolSnapshot', {
          'turnId': 't',
          'itemId': 'tool',
          'toolName': 'bash',
          'command': 'npm test',
          'status': 'inProgress',
          'output': '保留输出',
        }),
        output('pi-agent/inputStatus', {
          'turnId': 't',
          'inputId': 'input',
          'status': 'queued',
        }),
        output('pi-agent/retryStatus', {'turnId': 't', 'status': 'running'}),
        output('item/reasoning/textDelta', {
          'turnId': 't',
          'itemId': 'm',
          'sourceProvider': 'pi-agent',
        }, chunk: '思考预览'),
      ],
    );
    final messages = mapper.applyEvent(
      currentMessages: pending,
      event: output('turn/completed', {
        'turnId': 't',
        'turn': {'id': 't', 'status': 'failed'},
      }),
    );
    expect(
      messages
          .where((m) => m.id.startsWith('pi-') || m.id.startsWith('reasoning-'))
          .every((m) => m.isComplete),
      isTrue,
    );
    final tool = messages.singleWhere((m) => m.id == 'pi-tool-t-tool');
    expect(tool.text, '已取消：npm test');
    expect(tool.details!.any((d) => d.body == '保留输出'), isTrue);
    expect(
      messages.singleWhere((m) => m.id == 'pi-input-t-input').text,
      '输入未处理，已取消',
    );
    expect(messages.singleWhere((m) => m.id == 'pi-retry-t').text, '重试失败');
    final thinking = messages.singleWhere((m) => m.id == 'reasoning-m');
    expect(thinking.text, '思考未完成');
    expect(thinking.details!.first.body, '思考预览');
  });

  test('Pi 规范终态优先于会话快照，其他轮次的处理中卡片不提前结束', () {
    final events = [
      GatewayEvent(
        type: 'session-user-input',
        sessionId: 's',
        timestamp: '2026-10-28T00:00:00Z',
        payload: {'prompt': '任务'},
      ),
      output('item/reasoning/textDelta', {
        'turnId': 't',
        'itemId': 'm',
      }, chunk: '预览'),
      output('pi-agent/retryStatus', {'turnId': 'other', 'status': 'running'}),
      output('turn/completed', {
        'turnId': 't',
        'turn': {'id': 't', 'status': 'failed'},
      }),
      GatewayEvent(
        type: 'session-finished',
        sessionId: 's',
        timestamp: '2026-10-28T00:00:02Z',
        payload: {
          'turnId': 't',
          'session': {'status': 'completed'},
        },
      ),
    ];
    final beforeSessionEnd = mapper.applyEvents(
      currentMessages: [],
      events: events.take(4),
    );
    expect(
      beforeSessionEnd.singleWhere((m) => m.id == 'pi-retry-other').isComplete,
      isFalse,
    );
    final messages = mapper.applyEvents(currentMessages: [], events: events);
    final turns = const SessionConversationTurnGrouper()
        .group(
          messages: messages,
          events: events,
          sessionStatus: 'completed',
          now: DateTime.utc(2026, 10, 28, 0, 1),
        )
        .whereType<SessionConversationTurnEntry>()
        .toList();
    // 本轮输出包含 other 的工具快照时不用于轮次状态断言；直接验证明确的 t 轮历史。
    final scopedEvents = [events[0], events[1], events[3], events[4]];
    final scoped = const SessionConversationTurnGrouper()
        .group(
          messages: mapper.applyEvents(
            currentMessages: [],
            events: scopedEvents,
          ),
          events: scopedEvents,
          sessionStatus: 'completed',
          now: DateTime.utc(2026, 10, 28, 0, 1),
        )
        .whereType<SessionConversationTurnEntry>();
    expect(scoped.single.status, SessionConversationTurnStatus.failed);
    expect(turns, isNotEmpty);
    expect(
      messages.singleWhere((m) => m.id == 'pi-retry-other').isComplete,
      isTrue,
    );
  });

  testWidgets('Pi 压缩摘要原位折叠，展开保留实际内容、token数和按需分页入口', (tester) async {
    final messages = mapper.buildMessages(
      session: session,
      events: [
        output('item/started', {
          'turnId': 't',
          'item': {'id': 'c', 'type': 'contextCompaction', 'status': 'running'},
        }),
        output('item/completed', {
          'turnId': 't',
          'item': {
            'id': 'c',
            'type': 'contextCompaction',
            'status': 'completed',
            'summary': '# 任务背景\n真实上下文',
            'tokensBefore': 150000,
            'summaryTruncated': true,
            'summaryContent': {'contentRef': 'summary'},
          },
        }),
      ],
    );
    final compaction = messages.singleWhere((m) => m.id == 'c');
    expect(
      compaction.details!.singleWhere((d) => d.title == '压缩摘要').body,
      '# 任务背景\n真实上下文',
    );
    const first = '# 完整上下文\n';
    const last = '尾部内容';
    final next = utf8.encode(first).length;
    final requests = <(String, int)>[];
    await tester.pumpWidget(
      MaterialApp(
        home: HistoricalDiffScope(
          load: (ref, offset) async {
            requests.add((ref, offset));
            final text = offset == 0 ? first : last;
            return {
              'contentRef': ref,
              'text': text,
              'startByte': offset,
              'endByte': offset + utf8.encode(text).length,
              if (offset == 0) 'nextOffset': next,
              'omittedBytes': 0,
            };
          },
          child: Scaffold(
            body: SingleChildScrollView(
              child: SystemEventCard(message: compaction),
            ),
          ),
        ),
      ),
    );
    expect(find.text('压缩摘要'), findsNothing);
    expect(requests, isEmpty);
    await tester.tap(find.text('上下文已压缩'));
    // 展开首帧已构建详情，但手风琴仍在裁剪链接的点击区域。
    await tester.pumpAndSettle();
    expect(find.text('150000 tokens'), findsOneWidget);
    expect(find.text('压缩摘要'), findsOneWidget);
    expect(find.textContaining('真实上下文'), findsOneWidget);
    expect(requests, isEmpty);
    await tester.ensureVisible(find.text('查看完整内容'));
    await tester.tap(find.text('查看完整内容').hitTestable());
    await tester.pump();
    await settleCodeReader(tester);
    expect(requests, [('summary', 0)]);
    expect(find.byType(PiHistoricalDiffPage), findsOneWidget);
    expect(
      tester.widget<CodeDocumentView>(find.byType(CodeDocumentView)).isDiff,
      isFalse,
    );
    String content() =>
        tester.widget<CodeDocumentView>(find.byType(CodeDocumentView)).content;
    expect(content(), first);
    await tester.tap(find.text('下一页'));
    await tester.pump();
    await settleCodeReader(tester);
    expect(content(), last);
    await tester.tap(find.text('上一页'));
    await tester.pump();
    await settleCodeReader(tester);
    expect(content(), first);
    expect(requests, [('summary', 0), ('summary', next), ('summary', 0)]);
    expect(tester.takeException(), isNull);
  });

  test('Pi 长输出带引用，存储不可用时明确提示截断，失败压缩不冒充摘要', () {
    final messages = mapper.buildMessages(
      session: session,
      events: [
        output('pi-agent/toolSnapshot', {
          'turnId': 't',
          'itemId': 'read',
          'toolName': 'read',
          'status': 'completed',
          'output': 'preview',
          'outputTruncated': true,
          'outputContent': {'contentRef': 'tool'},
        }),
        output('pi-agent/toolSnapshot', {
          'turnId': 't',
          'itemId': 'read2',
          'toolName': 'read',
          'status': 'completed',
          'output': 'preview',
          'outputTruncated': true,
        }),
        output('item/completed', {
          'turnId': 't',
          'item': {
            'id': 'failed',
            'type': 'contextCompaction',
            'status': 'failed',
            'error': 'timeout',
          },
        }),
      ],
    );
    expect(
      messages
          .singleWhere((m) => m.id == 'pi-tool-t-read')
          .details!
          .firstWhere((d) => d.title == '输出')
          .contentRef,
      'tool',
    );
    expect(
      messages
          .singleWhere((m) => m.id == 'pi-tool-t-read2')
          .details!
          .any((d) => d.body.contains('完整内容未保留')),
      isTrue,
    );
    final failed = messages.singleWhere((m) => m.id == 'failed');
    expect(failed.text, '上下文压缩失败');
    expect(failed.details!.any((d) => d.title == '压缩摘要'), isFalse);
  });
}
