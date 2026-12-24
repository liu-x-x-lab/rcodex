import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/schedule_draft.dart';
import 'package:remote_vibecoding_mobile/models/schedule_run_result.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_turn_grouper.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/schedule_draft_card.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/schedule_run_result_card.dart';

void main() {
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  const pendingDraft = ScheduleDraftModel(
    id: 'draft-1',
    operation: 'create',
    sourceSessionId: 'session-1',
    status: 'pending',
    confirmationToken: 'confirm-token',
    createdAt: '2026-08-23T08:00:00.000Z',
    expiresAt: '2026-08-23T08:30:00.000Z',
    input: ScheduleDraftInputModel(
      name: '每日新闻',
      description: '工作日早报',
      executionMode: 'assistant',
      prompt: '搜索并总结今天的重要新闻',
      triggerType: 'cron',
      triggerExpression: '0 9 * * 1-5',
      timezone: 'Asia/Shanghai',
      notificationChannelIds: ['channel-1'],
    ),
  );

  testWidgets('草稿卡片展示字段并防止确认按钮连击', (tester) async {
    final completer = Completer<ScheduleDraftModel>();
    var submissions = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScheduleDraftCard(
            draft: pendingDraft,
            resolveDraft: (draft, action) {
              submissions += 1;
              expect(action, ScheduleDraftAction.confirm);
              return completer.future;
            },
          ),
        ),
      ),
    );

    expect(find.text('每日新闻'), findsOneWidget);
    expect(find.textContaining('0 9 * * 1-5'), findsOneWidget);
    expect(find.textContaining('1 个通知渠道'), findsOneWidget);

    await tester.tap(find.text('确认'));
    await tester.tap(find.text('确认'));
    await tester.pump();
    expect(submissions, 1);

    completer.complete(
      pendingDraft.copyWith(
        status: 'confirmed',
        scheduleId: 'schedule-1',
        clearConfirmationToken: true,
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('已确认'), findsOneWidget);
    expect(find.text('确认'), findsNothing);
  });

  testWidgets('取消后的草稿不再显示操作按钮', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScheduleDraftCard(
            draft: pendingDraft,
            resolveDraft: (draft, action) async => draft.copyWith(
              status: 'cancelled',
              clearConfirmationToken: true,
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(find.text('已取消'), findsOneWidget);
    expect(find.text('确认'), findsNothing);
  });

  testWidgets('英文草稿卡片本地化通知数量和固定周期', (tester) async {
    AppText.setLocalePreset(AppLocalePreset.en);
    const intervalDraft = ScheduleDraftModel(
      id: 'draft-interval',
      operation: 'create',
      sourceSessionId: 'session-1',
      status: 'pending',
      confirmationToken: 'confirm-token',
      createdAt: '2026-08-23T08:00:00.000Z',
      expiresAt: '2026-08-23T08:30:00.000Z',
      input: ScheduleDraftInputModel(
        name: 'Interval task',
        description: '',
        executionMode: 'assistant',
        prompt: 'Run checks',
        triggerType: 'interval',
        intervalSeconds: 7200,
        timezone: 'Asia/Shanghai',
        notificationChannelIds: ['channel-1', 'channel-2'],
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScheduleDraftCard(
            draft: intervalDraft,
            resolveDraft: (draft, action) async => draft,
          ),
        ),
      ),
    );

    expect(find.text('Every 2 hours'), findsOneWidget);
    expect(find.text('2 notification channels'), findsOneWidget);
    expect(find.textContaining('个通知渠道'), findsNothing);
  });

  test('草稿更新事件合并到原消息并清除确认令牌', () {
    const session = RemoteSessionModel(
      id: 'session-1',
      provider: 'codex',
      title: '新闻任务',
      workspacePath: '',
      status: 'completed',
      command: 'codex app-server',
      args: [],
      canResume: true,
      resumeStatus: 'resumable',
      prompt: '每天给我看看新闻',
      createdAt: '2026-08-23T07:59:00.000Z',
      lastUpdatedAt: '2026-08-23T08:01:00.000Z',
    );
    const mapper = SessionEventMessageMapper();
    final messages = mapper.buildMessages(
      session: session,
      events: const [
        GatewayEvent(
          type: 'schedule-draft',
          timestamp: '2026-08-23T08:00:00.000Z',
          sessionId: 'session-1',
          payload: {
            'draft': {
              'id': 'draft-1',
              'operation': 'create',
              'sourceSessionId': 'session-1',
              'status': 'pending',
              'confirmationToken': 'confirm-token',
              'createdAt': '2026-08-23T08:00:00.000Z',
              'expiresAt': '2026-08-23T08:30:00.000Z',
              'input': {
                'name': '每日新闻',
                'description': '',
                'executionMode': 'assistant',
                'prompt': '搜索新闻',
                'trigger': {
                  'type': 'cron',
                  'expression': '0 9 * * *',
                  'timezone': 'Asia/Shanghai',
                },
                'notificationChannelIds': [],
              },
            },
          },
        ),
        GatewayEvent(
          type: 'schedule-draft-updated',
          timestamp: '2026-08-23T08:01:00.000Z',
          sessionId: 'session-1',
          payload: {
            'draftId': 'draft-1',
            'status': 'confirmed',
            'scheduleId': 'schedule-1',
          },
        ),
      ],
    );
    final message = messages.singleWhere((item) => item.isScheduleDraft);
    expect(message.scheduleDraft?.status, 'confirmed');
    expect(message.scheduleDraft?.scheduleId, 'schedule-1');
    expect(message.scheduleDraft?.confirmationToken, isNull);
    expect(message.scheduleDraft?.input?.name, '每日新闻');
  });

  test('普通事件窗口缺少草稿时仍从权威待确认集合生成卡片', () {
    const session = RemoteSessionModel(
      id: 'session-1',
      provider: 'codex',
      title: '新闻任务',
      workspacePath: '',
      status: 'completed',
      command: 'codex app-server',
      args: [],
      canResume: true,
      resumeStatus: 'resumable',
      prompt: '每天给我看看新闻',
      createdAt: '2026-08-23T07:59:00.000Z',
      lastUpdatedAt: '2026-08-23T08:01:00.000Z',
    );

    final messages = const SessionEventMessageMapper().buildMessages(
      session: session,
      events: const [],
      pendingScheduleDrafts: const [pendingDraft],
    );

    final message = messages.singleWhere((item) => item.isScheduleDraft);
    expect(message.scheduleDraft?.id, 'draft-1');
    expect(message.scheduleDraft?.canResolve, isTrue);
  });

  test('草稿更新事件优先于并发返回的旧待确认集合', () {
    const session = RemoteSessionModel(
      id: 'session-1',
      provider: 'codex',
      title: '新闻任务',
      workspacePath: '',
      status: 'completed',
      command: 'codex app-server',
      args: [],
      canResume: true,
      resumeStatus: 'resumable',
      prompt: '每天给我看看新闻',
      createdAt: '2026-08-23T07:59:00.000Z',
      lastUpdatedAt: '2026-08-23T08:01:00.000Z',
    );

    final messages = const SessionEventMessageMapper().buildMessages(
      session: session,
      pendingScheduleDrafts: const [pendingDraft],
      events: const [
        GatewayEvent(
          type: 'schedule-draft-updated',
          timestamp: '2026-08-23T08:01:00.000Z',
          sessionId: 'session-1',
          payload: {'draftId': 'draft-1', 'status': 'confirmed'},
        ),
      ],
    );

    expect(messages.where((item) => item.isScheduleDraft), isEmpty);
  });

  test('轮次分组把草稿卡片从处理流水中剥离', () {
    const draftMessage = ChatMessageModel(
      id: 'schedule-draft-draft-1',
      type: 'schedule-draft',
      text: '每日新闻',
      timestamp: '2026-08-23T08:00:02.000Z',
      isComplete: true,
      scheduleDraft: pendingDraft,
    );
    const userMessage = ChatMessageModel(
      id: 'user-1',
      type: 'user',
      text: '每天给我看看新闻',
      timestamp: '2026-08-23T08:00:00.000Z',
      isComplete: true,
    );
    const finalAnswer = ChatMessageModel(
      id: 'assistant-1',
      type: 'assistant',
      text: '任务草稿已生成，请确认。',
      timestamp: '2026-08-23T08:00:03.000Z',
      isComplete: true,
      assistantPhase: 'final_answer',
    );
    final entries = const SessionConversationTurnGrouper().group(
      messages: const [userMessage, draftMessage, finalAnswer],
      events: const [],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 8, 23, 8, 0, 4),
    );
    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.actionMessages, const [draftMessage]);
    expect(
      turn.stages.expand((stage) => stage.processMessages),
      isNot(contains(draftMessage)),
    );
    expect(turn.finalAnswer, finalAnswer);
  });

  test('本地事件缓存不保存草稿确认令牌', () {
    const event = GatewayEvent(
      type: 'schedule-draft',
      timestamp: '2026-08-23T08:00:00.000Z',
      payload: {
        'draft': {'id': 'draft-1', 'confirmationToken': 'confirm-token'},
      },
    );
    final cached = event.toCacheJson();
    final draft = ((cached['payload'] as Map)['draft'] as Map);
    expect(draft.containsKey('confirmationToken'), isFalse);
  });

  test('隔离执行结果事件映射为轮次级独立操作卡', () {
    const session = RemoteSessionModel(
      id: 'source-session',
      provider: 'codex',
      title: '新闻任务',
      workspacePath: '',
      status: 'completed',
      command: 'codex app-server',
      args: [],
      canResume: true,
      resumeStatus: 'resumable',
      prompt: '每天给我看看新闻',
      createdAt: '2026-08-24T07:59:00.000Z',
      lastUpdatedAt: '2026-08-24T08:05:00.000Z',
    );
    const resultEvent = GatewayEvent(
      type: 'schedule-run-result',
      timestamp: '2026-08-24T08:05:00.000Z',
      sessionId: 'source-session',
      payload: {
        'scheduleId': 'schedule-1',
        'scheduleRunId': 'run-1',
        'scheduleName': '每日新闻',
        'status': 'succeeded',
        'resultSummary': '今日重点新闻摘要',
        'content': '# 今日新闻\n\n完整正文',
        'executionSessionId': 'execution-session',
      },
    );

    final messages = const SessionEventMessageMapper().buildMessages(
      session: session,
      events: const [resultEvent],
    );
    final resultMessage = messages.singleWhere(
      (message) => message.isScheduleRunResult,
    );
    expect(resultMessage.scheduleRunResult?.scheduleName, '每日新闻');
    expect(resultMessage.scheduleRunResult?.content, '# 今日新闻\n\n完整正文');

    final entries = const SessionConversationTurnGrouper().group(
      messages: messages,
      events: const [resultEvent],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 8, 24, 8, 5, 1),
    );
    final turn = entries.single as SessionConversationTurnEntry;
    expect(turn.actionMessages, contains(resultMessage));
    expect(
      turn.stages.expand((stage) => stage.processMessages),
      isNot(contains(resultMessage)),
    );
  });

  testWidgets('结果卡可展开完整正文并打开执行会话', (tester) async {
    var openedSessionId = '';
    const result = ScheduleRunResultModel(
      scheduleId: 'schedule-1',
      scheduleRunId: 'run-1',
      scheduleName: '每日新闻',
      status: 'succeeded',
      resultSummary: '今日重点新闻摘要',
      content: '# 今日新闻\n\n完整正文',
      executionSessionId: 'execution-session',
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScheduleRunResultCard(
            result: result,
            namespaceId: 'gateway-1',
            sourceSessionId: 'source-session',
            onOpenSession: (sessionId) => openedSessionId = sessionId,
          ),
        ),
      ),
    );

    expect(find.text('今日重点新闻摘要'), findsOneWidget);
    expect(find.text('完整正文'), findsNothing);
    await tester.tap(find.text('展开完整结果'));
    await tester.pumpAndSettle();
    expect(find.text('完整正文'), findsOneWidget);

    await tester.tap(find.text('查看会话'));
    expect(openedSessionId, 'execution-session');
  });
}
