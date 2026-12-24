import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/models/session_plan_snapshot.dart';
import 'package:remote_vibecoding_mobile/services/agent_timeline_message_mapper.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_render_projection.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_turn_grouper.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';
import 'package:remote_vibecoding_mobile/services/session_event_window.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_plan_card.dart';

void main() {
  const session = RemoteSessionModel(
    id: 'session-1',
    provider: 'antigravity',
    title: '过程与计划测试',
    workspacePath: '/tmp/app',
    status: 'running',
    command: 'agy',
    args: ['acp'],
    canResume: true,
    resumeStatus: 'resumable',
    prompt: '检查当前任务',
    createdAt: '2026-11-27T10:00:00Z',
    lastUpdatedAt: '2026-11-27T10:01:00Z',
  );

  setUp(() {
    AppText.setLocalePreset(AppLocalePreset.zh);
  });

  group('Antigravity focus 与全协议思考/计划映射', () {
    const mapper = SessionEventMessageMapper();

    test('区分 focus 进度与普通 notice 提示', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            sessionId: 'session-1',
            timestamp: '2026-11-27T10:00:01Z',
            payload: {
              'eventType': 'antigravity/notice',
              'chunk': '',
              'jsonPayload': {
                'sourceProvider': 'antigravity',
                'turnId': 'turn-1',
                'noticeKind': 'focus',
                'message': '正在核对协议事件投影',
              },
            },
          ),
          GatewayEvent(
            type: 'session-output',
            sessionId: 'session-1',
            timestamp: '2026-11-27T10:00:02Z',
            payload: {
              'eventType': 'antigravity/notice',
              'chunk': '',
              'jsonPayload': {
                'sourceProvider': 'antigravity',
                'turnId': 'turn-1',
                'message': '普通提示',
              },
            },
          ),
        ],
      );

      final focus = messages.singleWhere(
        (m) => m.text == '正在核对协议事件投影',
      );
      expect(focus.eventType, 'focus');
      expect(focus.tag, '进度');

      final notice = messages.singleWhere((m) => m.text == '普通提示');
      expect(notice.eventType, 'notice');
      expect(notice.tag, '提示');
    });

    test('支持 item/reasoning/summaryTextDelta 与 item/completed reasoning 提取', () {
      final messages = mapper.buildMessages(
        session: session,
        events: const [
          GatewayEvent(
            type: 'session-output',
            sessionId: 'session-1',
            timestamp: '2026-11-27T10:00:01Z',
            payload: {
              'eventType': 'item/reasoning/summaryTextDelta',
              'chunk': '先检查事件过滤，',
              'jsonPayload': {
                'itemId': 'reason-summary',
                'turnId': 'turn-1',
              },
            },
          ),
          GatewayEvent(
            type: 'session-output',
            sessionId: 'session-1',
            timestamp: '2026-11-27T10:00:02Z',
            payload: {
              'eventType': 'item/reasoning/summaryTextDelta',
              'chunk': '',
              'jsonPayload': {
                'itemId': 'reason-summary',
                'turnId': 'turn-1',
                'delta': '再核对 UI 投影。',
              },
            },
          ),
          GatewayEvent(
            type: 'session-output',
            sessionId: 'session-1',
            timestamp: '2026-11-27T10:00:03Z',
            payload: {
              'eventType': 'item/completed',
              'chunk': '',
              'jsonPayload': {
                'turnId': 'turn-1',
                'item': {
                  'id': 'reason-completed',
                  'type': 'reasoning',
                  'summary': [
                    {'type': 'summary_text', 'text': '第一段思考摘要'},
                  ],
                  'content': [
                    {'type': 'reasoning_text', 'text': '第二段兜底文本'},
                  ],
                },
              },
            },
          ),
          GatewayEvent(
            type: 'session-output',
            sessionId: 'session-1',
            timestamp: '2026-11-27T10:00:04Z',
            payload: {
              'eventType': 'item/completed',
              'chunk': '',
              'jsonPayload': {
                'turnId': 'turn-1',
                'item': {
                  'id': 'reason-encrypted-only',
                  'type': 'reasoning',
                  'encrypted_content': 'ciphertext',
                },
              },
            },
          ),
        ],
      );

      final streaming = messages.singleWhere(
        (m) => m.id == 'reasoning-reason-summary',
      );
      expect(streaming.details!.single.body, '先检查事件过滤，再核对 UI 投影。');

      final completed = messages.singleWhere(
        (m) => m.id == 'reasoning-reason-completed',
      );
      expect(completed.text, '思考完成');
      expect(completed.eventType, 'reasoning');
      expect(completed.details!.single.body, '第一段思考摘要');
      expect(
        messages.any((m) => m.id == 'reasoning-reason-encrypted-only'),
        isFalse,
      );
    });

    test('filterReplayedSessionDeltas 去重 summaryTextDelta', () {
      const delta = GatewayEvent(
        type: 'session-output',
        sessionId: 'session-1',
        timestamp: '2026-11-27T10:00:01Z',
        payload: {
          'eventType': 'item/reasoning/summaryTextDelta',
          'chunk': 'abc',
          'jsonPayload': {'itemId': 'r1', 'delta': 'abc'},
        },
      );
      expect(filterReplayedSessionDeltas([delta], [delta]), isEmpty);
    });

    test('turn/plan/updated 与 todo Timeline 生成标准化内联计划消息与快照', () {
      const turnPlanEvent = GatewayEvent(
        type: 'session-output',
        sessionId: 'session-1',
        timestamp: '2026-11-27T10:00:02Z',
        payload: {
          'eventType': 'turn/plan/updated',
          'chunk': '',
          'jsonPayload': {
            'turnId': 'turn-1',
            'explanation': '按阶段推进重构',
            'plan': [
              {'step': '梳理模型', 'status': 'done'},
              {'title': '补齐投影', 'status': 'in_progress'},
              {'text': '补充单测', 'status': 'pending'},
            ],
          },
        },
      );
      final eventMessages = mapper.buildMessages(
        session: session,
        events: const [turnPlanEvent],
      );
      final planMsg = eventMessages.singleWhere((m) => m.isPlan);
      expect(planMsg.id, 'plan-turn-1');
      expect(planMsg.planSnapshot?.explanation, '按阶段推进重构');
      expect(planMsg.planSnapshot?.completedCount, 1);
      expect(planMsg.planSnapshot?.activeStep?.step, '补齐投影');

      const todoItem = AgentTimelineItem(
        itemId: 'todo-1',
        sessionId: 'session-1',
        kind: 'todo',
        createdAt: '2026-11-27T10:00:03Z',
        updatedAt: '2026-11-27T10:00:05Z',
        turnId: 'turn-1',
        title: '任务清单',
        entries: [
          {'content': '梳理模型', 'status': 'completed'},
          {'content': '补齐投影', 'status': 'completed'},
          {'content': '补充单测', 'status': 'in-progress'},
        ],
      );
      final timelineMessages = const AgentTimelineMessageMapper()
          .mergeTimelineItems(eventMessages, const [todoItem]);
      final mergedPlan = timelineMessages.singleWhere((m) => m.isPlan);
      expect(mergedPlan.planSnapshot?.completedCount, 2);
      expect(mergedPlan.planSnapshot?.activeStep?.step, '补充单测');

      final latestSnapshot = SessionPlanSnapshotModel.fromEvents(
        const [turnPlanEvent],
        timelineItems: const [todoItem],
      );
      expect(latestSnapshot?.completedCount, 2);
      expect(latestSnapshot?.activeStep?.step, '补充单测');
    });
  });

  group('折叠过程边界与内联计划分组', () {
    const grouper = SessionConversationTurnGrouper();
    const projection = SessionConversationRenderProjection();

    test('focus 与思考内容保留在可折叠过程内，不外露到回答区；计划卡片独立展示', () {
      const user = ChatMessageModel(
        id: 'user-1',
        type: 'user',
        text: '帮忙检查一下',
        timestamp: '2026-11-27T10:00:00Z',
        isComplete: true,
      );
      const command = ChatMessageModel(
        id: 'cmd-1',
        type: 'command',
        toolType: 'shell',
        command: 'flutter test',
        text: 'flutter test',
        timestamp: '2026-11-27T10:00:01Z',
        isComplete: true,
        turnId: 'turn-1',
      );
      const reasoning = ChatMessageModel(
        id: 'reason-1',
        type: 'system',
        eventType: 'reasoning',
        tag: '思考',
        text: '思考完成',
        timestamp: '2026-11-27T10:00:02Z',
        isComplete: true,
        turnId: 'turn-1',
        details: [
          ChatMessageDetail(title: '思考过程', body: '正在检查模型字段映射'),
        ],
      );
      const focus = ChatMessageModel(
        id: 'focus-1',
        type: 'system',
        eventType: 'focus',
        tag: '进度',
        text: '正在验证移动端过程投影',
        timestamp: '2026-11-27T10:00:03Z',
        isComplete: true,
        turnId: 'turn-1',
      );
      final plan = ChatMessageModel(
        id: 'plan-turn-1',
        type: 'plan',
        text: '验证投影',
        timestamp: '2026-11-27T10:00:04Z',
        isComplete: false,
        eventType: 'turn/plan/updated',
        turnId: 'turn-1',
        planSnapshot: const SessionPlanSnapshotModel(
          sessionId: 'session-1',
          threadId: '',
          turnId: 'turn-1',
          steps: [
            SessionPlanStepModel(step: '修改代码', status: 'completed'),
            SessionPlanStepModel(step: '验证投影', status: 'inProgress'),
          ],
          updatedAt: '2026-11-27T10:00:04Z',
        ),
      );
      const finalAnswer = ChatMessageModel(
        id: 'final-1',
        type: 'assistant',
        assistantPhase: 'final_answer',
        text: '已经完成修改并验证通过。',
        timestamp: '2026-11-27T10:00:06Z',
        isComplete: true,
        turnId: 'turn-1',
      );

      // 运行中：focus 与思考全部留在 processMessages 中，plan 独立进入 actionMessages。
      final runningTurn =
          grouper
                  .group(
                    messages: [user, command, reasoning, focus, plan],
                    events: const [],
                    activeTurnId: 'turn-1',
                    sessionStatus: 'running',
                    now: DateTime.utc(2026, 11, 27, 10, 0, 5),
                  )
                  .single
              as SessionConversationTurnEntry;
      expect(runningTurn.actionMessages, [plan]);
      expect(
        runningTurn.stages.single.processMessages,
        [command, reasoning, focus],
      );

      final collapsedRows = projection.project(
        entries: [runningTurn],
        isStageProcessExpanded: (_) => false,
      );
      expect(collapsedRows.map((r) => r.id), [
        'turn:turn-1:user:user-1',
        'turn:turn-1:stage:cmd-1:process-header',
        'turn:turn-1:action:plan-turn-1',
      ]);

      final expandedRows = projection.project(
        entries: [runningTurn],
        isStageProcessExpanded: (_) => true,
      );
      expect(expandedRows.map((r) => r.id), [
        'turn:turn-1:user:user-1',
        'turn:turn-1:stage:cmd-1:process-header',
        'turn:turn-1:stage:cmd-1:process:cmd-1',
        'turn:turn-1:stage:cmd-1:process:reason-1',
        'turn:turn-1:stage:cmd-1:process:focus-1',
        'turn:turn-1:action:plan-turn-1',
      ]);

      // 顶部计划浮窗显示进行中计划时，流水中隐藏同 ID 计划卡片，避免上下重复展示。
      final deduplicatedRows = projection.project(
        entries: [runningTurn],
        isStageProcessExpanded: (_) => false,
        hiddenPlanMessageId: 'plan-turn-1',
      );
      expect(deduplicatedRows.map((r) => r.id), [
        'turn:turn-1:user:user-1',
        'turn:turn-1:stage:cmd-1:process-header',
      ]);

      // 计划完成后或顶栏收起（hiddenPlanMessageId == null）时，计划卡片回到流水中呈现。
      final completedPlan = plan.copyWith(
        isComplete: true,
        planSnapshot: const SessionPlanSnapshotModel(
          sessionId: 'session-1',
          threadId: '',
          turnId: 'turn-1',
          steps: [
            SessionPlanStepModel(step: '修改代码', status: 'completed'),
            SessionPlanStepModel(step: '验证投影', status: 'completed'),
          ],
          updatedAt: '2026-11-27T10:00:05Z',
        ),
      );
      final completedTurn =
          grouper
                  .group(
                    messages: [user, command, reasoning, focus, completedPlan, finalAnswer],
                    events: const [],
                    sessionStatus: 'completed',
                    now: DateTime.utc(2026, 11, 27, 10, 0, 7),
                  )
                  .single
              as SessionConversationTurnEntry;
      expect(completedTurn.finalAnswer, finalAnswer);
      expect(completedTurn.actionMessages, [completedPlan]);

      final completedRows = projection.project(
        entries: [completedTurn],
        isStageProcessExpanded: (_) => false,
        hiddenPlanMessageId: 'plan-turn-1',
      );
      expect(completedRows.map((r) => r.id), [
        'turn:turn-1:user:user-1',
        'turn:turn-1:stage:cmd-1:process-header',
        'turn:turn-1:action:plan-turn-1',
        'turn:turn-1:final:final-1',
      ]);
    });
  });

  testWidgets('SessionPlanCard 支持进度展示、步骤列表与点击展开收起', (tester) async {
    const runningSnapshot = SessionPlanSnapshotModel(
      sessionId: 'session-1',
      threadId: '',
      turnId: 'turn-1',
      explanation: '先对齐事件，再渲染卡片',
      steps: [
        SessionPlanStepModel(step: '对齐事件', status: 'completed'),
        SessionPlanStepModel(step: '渲染卡片', status: 'inProgress'),
      ],
      updatedAt: '2026-11-27T10:00:02Z',
    );
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SessionPlanCard(snapshot: runningSnapshot),
        ),
      ),
    );

    expect(find.text('执行计划'), findsOneWidget);
    expect(find.text('1 / 2'), findsOneWidget);
    expect(find.text('先对齐事件，再渲染卡片'), findsOneWidget);
    expect(find.text('对齐事件'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('session-plan-card-toggle-turn-1')));
    await tester.pump();
    expect(find.text('先对齐事件，再渲染卡片'), findsNothing);
  });
}
