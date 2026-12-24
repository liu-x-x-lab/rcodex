import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/screens/botgroup_detail_screen.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_card.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_state.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_drawer_tile.dart';

void main() {
  test('resolveBotGroupAskCardState 遵守一卡一态、忽略态与历史老卡防复活规则', () {
    final askA = BotGroupMessageModel.fromJson({
      'seq': 10,
      'id': 'gm-10',
      'groupId': 'g1',
      'senderType': 'bot',
      'senderBotId': 'bot-a',
      'senderName': '前端',
      'kind': 'chat',
      'content': '请确认方案 A',
      'meta': {
        'askUser': true,
        'askUserQuestion': '是否执行方案 A？',
        'askUserOptions': ['1. 执行', '2. 暂缓'],
        'askUserStatus': 'pending',
      },
    });
    final askB = BotGroupMessageModel.fromJson({
      'seq': 11,
      'id': 'gm-11',
      'groupId': 'g1',
      'senderType': 'bot',
      'senderBotId': 'bot-b',
      'senderName': '后端',
      'kind': 'chat',
      'content': '请确认方案 B',
      'meta': {
        'askUser': true,
        'askUserQuestion': '是否启用缓存？',
        'askUserOptions': ['1. 启用', '2. 直连'],
        'askUserStatus': 'pending',
      },
    });
    final casualUserMsg = BotGroupMessageModel.fromJson({
      'seq': 12,
      'id': 'gm-12',
      'groupId': 'g1',
      'senderType': 'user',
      'senderName': '管理员',
      'kind': 'chat',
      'content': '先帮我看下接口日志',
    });

    final cards = [askA, askB];
    final stats = mergeBotGroupPendingAsks(messages: cards);
    expect(stats.length, 2);
    expect(
      mergeBotGroupPendingAsks(messages: cards, statsPendingAsks: const []),
      isEmpty,
    );
    for (final marker in [
      {'resolvedAskSeqs': [10]},
      {'replyToAskSeq': 10},
    ]) {
      final reply = BotGroupMessageModel.fromJson({
        'seq': 12,
        'senderType': 'user',
        'content': '执行',
        'meta': marker,
      });
      final state = resolveBotGroupAskCardState(
        message: askA,
        allMessages: [...cards, reply],
      );
      expect(state.status, BotGroupAskUserStatus.resolved);
      expect(state.resolvedBySeq, 12);
      expect(state.matchedReply, '执行');
      final patched = settleBotGroupAskCards(cards, reply);
      expect(patched.first.askUserStatus, BotGroupAskUserStatus.resolved);
      expect(patched.last.askUserStatus, BotGroupAskUserStatus.pending);
      for (final page in [patched, [...cards, reply], [reply]]) {
        final pending = mergeBotGroupPendingAsks(
          messages: page,
          statsPendingAsks: stats,
        );
        expect(pending.map((item) => item.seq), [11]);
      }
    }

    // 无关用户聊天绝不误关闭显式 pending 卡片
    expect(
      resolveBotGroupAskCardState(
        message: askA,
        allMessages: [askA, askB, casualUserMsg],
        lastUserMessageSeq: 12,
      ).status,
      BotGroupAskUserStatus.pending,
    );
    expect(
      resolveBotGroupAskCardState(
        message: askB,
        allMessages: [askA, askB, casualUserMsg],
        lastUserMessageSeq: 12,
      ).status,
      BotGroupAskUserStatus.pending,
    );

    // 仅拍板 A 后，A 变为 resolved，B 保持 pending
    final resolvedA = askA.copyWithAskSettlement(
      askUserStatus: BotGroupAskUserStatus.resolved,
      askResolvedBySeq: 13,
      askResolvedReply: '选择方案 1：执行',
    );
    final stateA = resolveBotGroupAskCardState(
      message: resolvedA,
      allMessages: [resolvedA, askB, casualUserMsg],
      lastUserMessageSeq: 13,
    );
    expect(stateA.status, BotGroupAskUserStatus.resolved);
    expect(stateA.matchedReply, '选择方案 1：执行');

    final stateB = resolveBotGroupAskCardState(
      message: askB,
      allMessages: [resolvedA, askB, casualUserMsg],
      lastUserMessageSeq: 13,
    );
    expect(stateB.status, BotGroupAskUserStatus.pending);

    // 历史老卡缺省 askUserStatus 时，seq < lastUserMessageSeq 判为 resolved，零复活
    final legacyResolved = BotGroupMessageModel.fromJson({
      'seq': 5,
      'id': 'gm-5',
      'groupId': 'g1',
      'senderType': 'bot',
      'senderBotId': 'pm',
      'senderName': 'PM',
      'kind': 'chat',
      'content': '旧拍板',
      'meta': {
        'askUser': true,
        'askUserQuestion': '旧问题',
      },
    });
    final legacyReply = BotGroupMessageModel.fromJson({
      'seq': 6,
      'id': 'gm-6',
      'groupId': 'g1',
      'senderType': 'user',
      'senderName': '管理员',
      'kind': 'chat',
      'content': '同意旧方案',
    });
    final legacyState = resolveBotGroupAskCardState(
      message: legacyResolved,
      allMessages: [legacyResolved, legacyReply],
      lastUserMessageSeq: 6,
    );
    expect(legacyState.status, BotGroupAskUserStatus.resolved);
    expect(legacyState.matchedReply, '同意旧方案');

    // dismissed 状态识别
    final dismissedB = askB.copyWithAskSettlement(
      askUserStatus: BotGroupAskUserStatus.dismissed,
      askDismissReason: 'user_dismissed',
    );
    expect(
      resolveBotGroupAskCardState(
        message: dismissedB,
        allMessages: [resolvedA, dismissedB],
        lastUserMessageSeq: 13,
      ).status,
      BotGroupAskUserStatus.dismissed,
    );
  });

  test('mergeBotGroupPendingAsks 合并 stats.pendingAsks 与本地消息并支持焦点顺延', () {
    final statsPending = [
      const BotGroupPendingAskItem(
        messageId: 'gm-2',
        seq: 2,
        botId: 'pm',
        senderName: 'PM',
        question: '分页外旧待拍板',
      ),
      const BotGroupPendingAskItem(
        messageId: 'gm-10',
        seq: 10,
        botId: 'ui',
        senderName: 'UI',
        question: '本地已忽略待拍板',
      ),
    ];
    final localDismissed = BotGroupMessageModel.fromJson({
      'seq': 10,
      'id': 'gm-10',
      'groupId': 'g1',
      'senderType': 'bot',
      'senderBotId': 'ui',
      'senderName': 'UI',
      'kind': 'chat',
      'content': '',
      'meta': {
        'askUser': true,
        'askUserQuestion': '本地已忽略待拍板',
        'askUserStatus': 'dismissed',
      },
    });
    final localPending = BotGroupMessageModel.fromJson({
      'seq': 20,
      'id': 'gm-20',
      'groupId': 'g1',
      'senderType': 'bot',
      'senderBotId': 'be',
      'senderName': 'Backend',
      'kind': 'chat',
      'content': '',
      'meta': {
        'askUser': true,
        'askUserQuestion': '新到待拍板',
        'askUserStatus': 'pending',
      },
    });

    final merged = mergeBotGroupPendingAsks(
      statsLatestSeq: 10,
      statsPendingAsks: statsPending,
      messages: [localDismissed, localPending],
      lastUserMessageSeq: 21,
    );
    expect(merged.map((e) => e.seq).toList(), [2, 20]);
    expect(
      resolveNextFocusedPendingAskSeq(items: merged, currentFocusedSeq: 10),
      20,
    );
    expect(
      resolveNextFocusedPendingAskSeq(
        items: [merged.first],
        currentFocusedSeq: 20,
      ),
      2,
    );
    expect(
      resolveNextFocusedPendingAskSeq(items: const [], currentFocusedSeq: 2),
      isNull,
    );
  });

  testWidgets('BotGroupAskUserCard 支持忽略按钮、已忽略静默折叠与只读展开', (
    tester,
  ) async {
    var dismissCount = 0;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Column(
            children: [
              BotGroupAskUserCard(
                question: '请选择方案',
                options: const ['方案 1', '方案 2'],
                senderName: 'PM',
                status: BotGroupAskUserStatus.pending,
                resolved: false,
                onConfirmReply: (_) async => true,
                onPrefillReply: (_) {},
                onDismiss: () => dismissCount += 1,
              ),
              BotGroupAskUserCard(
                question: '已被忽略的提问',
                options: const ['方案 A'],
                senderName: 'UI',
                status: BotGroupAskUserStatus.dismissed,
                resolved: false,
                onConfirmReply: (_) async => true,
                onPrefillReply: (_) {},
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final dismissBtn = find.byKey(const ValueKey('botgroup-ask-dismiss-btn'));
    expect(dismissBtn, findsOneWidget);
    final dismissRect = tester.getRect(dismissBtn);
    expect(dismissRect.width, greaterThanOrEqualTo(44));
    expect(dismissRect.height, greaterThanOrEqualTo(44));
    await tester.tap(dismissBtn);
    expect(dismissCount, 1);

    final dismissedRow = find.byKey(
      const ValueKey('botgroup-ask-dismissed-row'),
    );
    expect(dismissedRow, findsOneWidget);
    expect(find.text('已忽略'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('botgroup-ask-dismissed-detail')),
      findsNothing,
    );

    await tester.tap(dismissedRow);
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-ask-dismissed-detail')),
      findsOneWidget,
    );
    expect(find.text('已被忽略的提问'), findsOneWidget);
  });

  testWidgets('BotGroupPendingAskFloatingStrip 多卡模式支持 320px 零溢出与上下条切换', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    var prevCount = 0;
    var nextCount = 0;
    var locateCount = 0;
    var openCount = 0;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomLeft,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: BotGroupPendingAskFloatingStrip(
                question: '一条非常长的多并行待拍板问题摘要需要稳定截断',
                senderName: 'Backend',
                totalCount: 3,
                currentIndex: 1,
                onPrev: () => prevCount += 1,
                onNext: () => nextCount += 1,
                onLocate: () => locateCount += 1,
                onOpenSheet: () => openCount += 1,
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('待拍板 (3)'), findsOneWidget);
    expect(find.text('2/3'), findsOneWidget);

    final prevFinder = find.byKey(const ValueKey('botgroup-pending-ask-prev'));
    final nextFinder = find.byKey(const ValueKey('botgroup-pending-ask-next'));
    final prevRect = tester.getRect(prevFinder);
    final nextRect = tester.getRect(nextFinder);
    expect(prevRect.width, greaterThanOrEqualTo(44));
    expect(prevRect.height, greaterThanOrEqualTo(44));
    expect(nextRect.width, greaterThanOrEqualTo(44));
    expect(nextRect.height, greaterThanOrEqualTo(44));

    await tester.tap(prevFinder);
    await tester.tap(nextFinder);
    await tester.tap(find.byKey(const ValueKey('botgroup-pending-ask-locate')));
    await tester.tap(
      find.byKey(const ValueKey('botgroup-pending-ask-open-btn')),
    );
    expect(prevCount, 1);
    expect(nextCount, 1);
    expect(locateCount, 1);
    expect(openCount, 1);
  });

  testWidgets('BotGroupDrawerTile 与 BotGroupDetailScreen 展示待拍板计数与单行定位条切换', (
    tester,
  ) async {
    const auth = AuthConfig(
      baseUrl: 'http://127.0.0.1:8787',
      username: 'tester',
      token: 'tok',
    );
    final groupJson = {
      'id': 'multi-ask-group',
      'name': '双作业并发群',
      'members': [
        {'botId': 'bot-a', 'role': 'dev', 'handle': 'fe', 'name': '前端'},
        {'botId': 'bot-b', 'role': 'dev', 'handle': 'be', 'name': '后端'},
      ],
      'stats': {
        'pendingAsk': true,
        'pendingAskCount': 2,
        'pendingAskQuestion': '后端问题 B',
        'pendingAsks': [
          {
            'messageId': 'gm-1',
            'seq': 1,
            'botId': 'bot-a',
            'senderName': '前端',
            'question': '前端问题 A',
            'options': ['方案 1'],
          },
          {
            'messageId': 'gm-2',
            'seq': 2,
            'botId': 'bot-b',
            'senderName': '后端',
            'question': '后端问题 B',
            'options': ['方案 2'],
          },
        ],
      },
    };
    final group = BotGroupModel.fromJson(groupJson);
    expect(group.stats.pendingAskCount, 2);
    expect(group.stats.pendingAsks.length, 2);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: BotGroupDrawerTile(group: group, onOpen: () {}),
        ),
      ),
    );
    expect(find.text('待拍板 (2)'), findsOneWidget);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: BotGroupDetailScreen(
          config: auth,
          initialGroup: group,
          sendMessage: ({
            required content,
            mentions,
            attachments,
            preferQueue = false,
          }) async => BotGroupSendResult.fromJson({
            'userMessage': {
              'seq': 3,
              'groupId': 'multi-ask-group',
              'senderType': 'user',
              'kind': 'chat',
              'content': content,
              'meta': {
                'resolvedAskSeqs': [1, 2],
              },
            },
            'pendingAsks': [],
          }),
          fetchTimeline: ({beforeSeq, afterSeq}) async {
            // 让增量刷新保持挂起，确认仅靠发送回执即可收起定位条。
            if (afterSeq != null) {
              return Completer<BotGroupTimelineResponse>().future;
            }
            return BotGroupTimelineResponse.fromJson({
                'group': groupJson,
                'messages': [
                  {
                    'seq': 1,
                    'id': 'gm-1',
                    'groupId': 'multi-ask-group',
                    'senderType': 'bot',
                    'senderBotId': 'bot-a',
                    'senderName': '前端',
                    'kind': 'chat',
                    'content': '需要拍板 A',
                    'meta': {
                      'askUser': true,
                      'askUserQuestion': '前端问题 A',
                      'askUserOptions': ['方案 1'],
                      'askUserStatus': 'pending',
                    },
                  },
                  {
                    'seq': 2,
                    'id': 'gm-2',
                    'groupId': 'multi-ask-group',
                    'senderType': 'bot',
                    'senderBotId': 'bot-b',
                    'senderName': '后端',
                    'kind': 'chat',
                    'content': '需要拍板 B',
                    'meta': {
                      'askUser': true,
                      'askUserQuestion': '后端问题 B',
                      'askUserOptions': ['方案 2'],
                      'askUserStatus': 'pending',
                    },
                  },
                ],
                'latestSeq': 2,
                'hasMore': false,
              });
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('botgroup-pending-ask-strip')), findsOneWidget);
    expect(find.text('待拍板 (2)'), findsOneWidget);
    expect(find.text('1/2'), findsOneWidget);
    expect(find.text('前端 · 前端问题 A'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('botgroup-pending-ask-next')));
    await tester.pumpAndSettle();
    expect(find.text('2/2'), findsOneWidget);
    expect(find.text('后端 · 后端问题 B'), findsOneWidget);

    await tester.enterText(
      find.byKey(const ValueKey('botgroup-composer-text-field')),
      '两个方案都执行',
    );
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('botgroup-send-button')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));
    expect(find.byKey(const ValueKey('botgroup-pending-ask-strip')), findsNothing);
    expect(find.text('待拍板 (2)'), findsNothing);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('多卡并存时点击补充说明展示绑定提示条、支持切换覆盖、手动取消与清空解绑', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(430, 932);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const auth = AuthConfig(
      baseUrl: 'http://127.0.0.1:8787',
      username: 'tester',
      token: 'tok',
    );
    final groupJson = {
      'id': 'bind-ask-group',
      'name': '绑定测试群',
      'members': [
        {'botId': 'bot-a', 'role': 'dev', 'handle': 'fe', 'name': '前端'},
        {'botId': 'bot-b', 'role': 'dev', 'handle': 'be', 'name': '后端'},
      ],
    };
    final group = BotGroupModel.fromJson(groupJson);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: BotGroupDetailScreen(
          config: auth,
          initialGroup: group,
          fetchTimeline: ({beforeSeq, afterSeq}) async {
            if (afterSeq != null) {
              return Completer<BotGroupTimelineResponse>().future;
            }
            return BotGroupTimelineResponse.fromJson({
              'group': groupJson,
              'messages': [
                {
                  'seq': 1,
                  'id': 'gm-1',
                  'groupId': 'bind-ask-group',
                  'senderType': 'bot',
                  'senderBotId': 'bot-a',
                  'senderName': '前端',
                  'kind': 'chat',
                  'content': '问题 A',
                  'meta': {
                    'askUser': true,
                    'askUserQuestion': '前端问题 A',
                    'askUserOptions': ['方案 1：A1', '方案 2：A2'],
                    'askUserStatus': 'pending',
                  },
                },
                {
                  'seq': 2,
                  'id': 'gm-2',
                  'groupId': 'bind-ask-group',
                  'senderType': 'bot',
                  'senderBotId': 'bot-b',
                  'senderName': '后端',
                  'kind': 'chat',
                  'content': '问题 B',
                  'meta': {
                    'askUser': true,
                    'askUserQuestion': '后端问题 B',
                    'askUserOptions': ['方案 1：B1', '方案 2：B2'],
                    'askUserStatus': 'pending',
                  },
                },
              ],
              'latestSeq': 2,
              'hasMore': false,
            });
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('botgroup-ask-reply-binding-bar')),
      findsNothing,
    );

    // 1) 通过卡片内「补充说明」绑定较早的 seq=1（前端）卡片
    final optLast = find.byKey(const ValueKey('botgroup-ask-option-1')).last;
    await tester.ensureVisible(optLast);
    await tester.pumpAndSettle();
    await tester.tap(optLast);
    await tester.pumpAndSettle();
    final prefillLast = find
        .byKey(const ValueKey('botgroup-ask-inline-prefill-btn'))
        .last;
    await tester.ensureVisible(prefillLast);
    await tester.pumpAndSettle();
    await tester.tap(prefillLast);
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-ask-reply-binding-bar')),
      findsOneWidget,
    );
    expect(find.textContaining('正在补充回复 前端'), findsOneWidget);

    // 2) 通过底部悬浮条打开总览面板并切换至后端卡（seq=2），点「填入补充」覆盖绑定
    await tester.tap(find.byKey(const ValueKey('botgroup-pending-ask-next')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const ValueKey('botgroup-pending-ask-open-btn')),
    );
    await tester.pumpAndSettle();
    final overviewSheet = find.byKey(const ValueKey('botgroup-ask-overview-sheet'));
    expect(overviewSheet, findsOneWidget);
    await tester.tap(
      find.descendant(
        of: overviewSheet,
        matching: find.byKey(const ValueKey('botgroup-ask-option-1')),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('填入补充'));
    await tester.pumpAndSettle();
    expect(find.textContaining('正在补充回复 后端'), findsOneWidget);

    // 3) 手动取消关联：提示条消失，草稿文本保留
    await tester.tap(find.byKey(const ValueKey('botgroup-ask-reply-clear-btn')));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-ask-reply-binding-bar')),
      findsNothing,
    );
    final field = tester.widget<TextField>(
      find.byKey(const ValueKey('botgroup-composer-text-field')),
    );
    expect(field.controller?.text, contains('方案 1：B1'));

    // 4) 重新通过卡片绑定后清空草稿：提示条自动消失
    final prefillLastAgain = find
        .byKey(const ValueKey('botgroup-ask-inline-prefill-btn'))
        .last;
    await tester.ensureVisible(prefillLastAgain);
    await tester.pumpAndSettle();
    await tester.tap(prefillLastAgain);
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-ask-reply-binding-bar')),
      findsOneWidget,
    );
    await tester.enterText(
      find.byKey(const ValueKey('botgroup-composer-text-field')),
      '',
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-ask-reply-binding-bar')),
      findsNothing,
    );

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });
}
