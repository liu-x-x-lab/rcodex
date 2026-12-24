import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/screens/botgroup_detail_screen.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_ambient_background.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_card.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_parser.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_composer_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_delegation_matcher.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_trace_parser.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_mention_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_steer_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/target_schedules_sheet.dart';

void main() {
  group('parseAskUserDecision', () {
    test('优先解析后端显式 askUserOptions 为可交互选项', () {
      final parsed = parseAskUserDecision('请选择发布策略', ['灰度 10% 上线', '全量发布；']);
      expect(parsed.prompt, '请选择发布策略');
      expect(parsed.interactiveChoices, isTrue);
      expect(parsed.options.length, 2);
      expect(parsed.options[0].key, '1');
      expect(parsed.options[0].label, '灰度 10% 上线');
      expect(parsed.options[1].label, '全量发布');
    });

    test('支持多行编号与行内编号，且自动识别全子问题为非直接拍板态', () {
      final multiLine = parseAskUserDecision(
        '需要确认部署方向：\nA. 维持当前静态托管\nB. 切到网关反代',
      );
      expect(multiLine.prompt, '需要确认部署方向：');
      expect(multiLine.interactiveChoices, isTrue);
      expect(multiLine.options.map((e) => e.key), ['A', 'B']);

      final subQuestions = parseAskUserDecision(
        '请补充：1）需要保留旧日志吗？2）超时阈值期望多少秒？',
      );
      expect(subQuestions.prompt, '请补充：');
      expect(subQuestions.interactiveChoices, isFalse);
      expect(subQuestions.options.every((e) => e.isSubQuestion), isTrue);
    });

    test('版本号等普通数字不被误拆分为选项', () {
      final versionText = parseAskUserDecision('确认是否升级到 2.1.0 版本发布？');
      expect(versionText.options, isEmpty);
      expect(versionText.interactiveChoices, isFalse);
    });
  });

  group('botgroup_delegation_matcher', () {
    final members = [
      BotGroupMemberModel.fromJson({
        'botId': 'dev-1',
        'role': 'dev',
        'handle': 'dev',
        'name': '主程研发',
      }),
      BotGroupMemberModel.fromJson({
        'botId': 'ops-1',
        'role': 'ops',
        'handle': 'ops',
        'name': '运维发布',
      }),
    ];

    test('优先依据 sourceMessageSeqs 精确匹配委派回复与实时活动', () {
      final messages = [
        BotGroupMessageModel.fromJson({
          'seq': 10,
          'senderType': 'bot',
          'senderBotId': 'pm-1',
          'senderName': 'PM',
          'kind': 'chat',
          'content': '阶段一派发',
          'meta': {
            'handoffs': [
              {'botId': 'dev-1', 'name': '主程研发', 'task': '实现阶段一'},
            ],
          },
        }),
        BotGroupMessageModel.fromJson({
          'seq': 12,
          'senderType': 'bot',
          'senderBotId': 'dev-1',
          'senderName': '主程研发',
          'kind': 'chat',
          'content': '这是阶段二的回复',
          'meta': {
            'sourceMessageSeqs': [11],
          },
        }),
      ];

      final reply = findDelegationReply(
        dispatchSeq: 10,
        targetBotId: 'dev-1',
        targetName: '主程研发',
        messages: messages,
        members: members,
      );
      expect(reply, isNull);

      final liveMatch = findDelegationLiveActivity(
        dispatchSeq: 10,
        targetBotId: 'dev-1',
        targetName: '主程研发',
        liveAct: BotGroupLiveActivityModel.fromJson({
          'botId': 'dev-1',
          'botName': '主程研发',
          'status': 'running',
          'label': '工作中',
          'sourceMessageSeqs': [10],
        }),
        messages: messages,
        members: members,
      );
      expect(liveMatch?.botId, 'dev-1');
    });

    test('无 sourceMessageSeqs 的旧消息遇 reset_context 或 forcedInterrupt 自动截断', () {
      final messages = [
        BotGroupMessageModel.fromJson({
          'seq': 1,
          'senderType': 'user',
          'senderName': '管理员',
          'kind': 'chat',
          'content': '第一轮',
        }),
        BotGroupMessageModel.fromJson({
          'seq': 2,
          'senderType': 'system',
          'senderName': '系统',
          'kind': 'stage_event',
          'content': '重置上下文',
          'meta': {'action': 'reset_context'},
        }),
        BotGroupMessageModel.fromJson({
          'seq': 3,
          'senderType': 'bot',
          'senderBotId': 'dev-1',
          'senderName': '主程研发',
          'kind': 'chat',
          'content': '新话题后的回复',
        }),
      ];

      expect(
        findDelegationReply(
          dispatchSeq: 1,
          targetBotId: 'dev-1',
          targetName: '主程研发',
          messages: messages,
          members: members,
        ),
        isNull,
      );
    });
  });

  group('BotGroupAskUserCard & 卡内原地确认', () {
    testWidgets('单点选项卡内高亮选中并展开双钮操作条，支持切换取消、确认发送与补充说明', (tester) async {
      final sent = <String>[];
      String? prefilled;

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: BotGroupAskUserCard(
              question: '请拍板认证方式：\n1. 沿用本地 Token\n2. 接入 OIDC 单点登录',
              senderName: '产品经理',
              resolved: false,
              onConfirmReply: (reply) async {
                sent.add(reply);
                return true;
              },
              onPrefillReply: (draft) => prefilled = draft,
            ),
          ),
        ),
      );

      // 单点选项不直接发送也不弹底部遮罩，而在卡内展开操作条
      await tester.tap(find.byKey(const ValueKey('botgroup-ask-option-1')));
      await tester.pumpAndSettle();
      expect(sent, isEmpty);
      expect(find.byKey(const ValueKey('botgroup-ask-confirm-sheet')), findsNothing);
      expect(
        find.byKey(const ValueKey('botgroup-ask-inline-actions')),
        findsOneWidget,
      );
      expect(find.text('确认选择方案 1'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('botgroup-ask-inline-prefill-btn')));
      await tester.pumpAndSettle();
      expect(prefilled, '选择方案 1：沿用本地 Token\n');

      // 切换选项 2，再点一次取消选中，再选中并确认发送
      await tester.tap(find.byKey(const ValueKey('botgroup-ask-option-2')));
      await tester.pumpAndSettle();
      expect(find.text('确认选择方案 2'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('botgroup-ask-option-2')));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('botgroup-ask-inline-actions')),
        findsNothing,
      );

      await tester.tap(find.byKey(const ValueKey('botgroup-ask-option-2')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('botgroup-ask-inline-send-btn')));
      await tester.pumpAndSettle();
      expect(sent, ['选择方案 2：接入 OIDC 单点登录']);
    });

    testWidgets('已拍板态自动折叠并可展开只读回顾；子问题态渲染填入模板按钮', (tester) async {
      String? prefilled;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Column(
              children: [
                BotGroupAskUserCard(
                  question: '1. 方案 A\n2. 方案 B',
                  resolved: true,
                  resolvedSummary: '选择方案 1：方案 A',
                  onConfirmReply: (_) async => true,
                  onPrefillReply: (_) {},
                ),
                BotGroupAskUserCard(
                  question: '请答复：\n1. 端口是多少？\n2. 是否开 TLS？',
                  resolved: false,
                  onConfirmReply: (_) async => true,
                  onPrefillReply: (v) => prefilled = v,
                ),
              ],
            ),
          ),
        ),
      );

      expect(find.byKey(const ValueKey('botgroup-ask-resolved-row')), findsOneWidget);
      expect(find.text('已拍板'), findsOneWidget);
      expect(find.byKey(const ValueKey('botgroup-ask-option-1')), findsNothing);
      expect(
        find.byKey(const ValueKey('botgroup-ask-resolved-detail')),
        findsNothing,
      );

      // 点击已拍板单行可展开只读回顾，仍不可再次提交选项
      await tester.tap(find.byKey(const ValueKey('botgroup-ask-resolved-row')));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('botgroup-ask-resolved-detail')),
        findsOneWidget,
      );
      expect(find.text('方案 A'), findsOneWidget);
      expect(find.byKey(const ValueKey('botgroup-ask-option-1')), findsNothing);

      await tester.tap(find.byKey(const ValueKey('botgroup-ask-template-btn')));
      expect(prefilled, '1. \n2. ');
    });
  });

  group('BotGroupSteerPreviewBar & BotGroupMessageDeliveryBadges', () {
    final members = [
      BotGroupMemberModel.fromJson({
        'botId': 'dev-1',
        'role': 'dev',
        'handle': 'dev',
        'name': '主程',
        'canSteer': true,
      }),
      BotGroupMemberModel.fromJson({
        'botId': 'ops-1',
        'role': 'ops',
        'handle': 'ops',
        'name': '运维',
        'canSteer': false,
      }),
    ];

    testWidgets('Steer 预告条覆盖默认追加、切排队与不可追加状态', (tester) async {
      var preferQueue = false;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: StatefulBuilder(
              builder: (context, setState) => Column(
                children: [
                  BotGroupSteerPreviewBar(
                    busyMentionedMembers: [members[0]],
                    preferQueue: preferQueue,
                    onTogglePreferQueue: () =>
                        setState(() => preferQueue = !preferQueue),
                  ),
                  BotGroupSteerPreviewBar(
                    busyMentionedMembers: [members[1]],
                    preferQueue: false,
                    onTogglePreferQueue: () {},
                  ),
                ],
              ),
            ),
          ),
        ),
      );

      expect(find.textContaining('中途追加（不中断当前工作）'), findsOneWidget);
      expect(find.textContaining('暂不支持中途追加，将排队处理'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('botgroup-steer-toggle-btn')));
      await tester.pump();
      expect(find.textContaining('已改为排队'), findsOneWidget);
      expect(find.text('恢复追加'), findsOneWidget);
    });

    testWidgets('投递微胶囊展示并在点击后弹出说明 Sheet', (tester) async {
      final msg = BotGroupMessageModel.fromJson({
        'seq': 9,
        'senderType': 'user',
        'senderName': '管理员',
        'kind': 'chat',
        'content': '补充要求',
        'meta': {
          'steeredBotIds': ['dev-1'],
          'steerFallbackBotIds': ['ops-1'],
          'busyDeferredBotIds': ['ops-1', 'qa-1'],
        },
      });

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: BotGroupMessageDeliveryBadges(
              message: msg,
              members: members,
            ),
          ),
        ),
      );

      expect(find.text('追加 @主程'), findsOneWidget);
      expect(find.text('自动排队 @运维'), findsOneWidget);
      expect(find.text('+1'), findsOneWidget);

      await tester.tap(find.text('+1'));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('botgroup-delivery-details-sheet')),
        findsOneWidget,
      );
      expect(find.text('消息投递状态说明'), findsOneWidget);
    });
  });

  group('BotGroupDelegationCards & Composer & LiveSheet', () {
    testWidgets('交棒卡片全部完成后 600ms 自动折叠且可手动展开', (tester) async {
      final members = [
        BotGroupMemberModel.fromJson({
          'botId': 'dev-1',
          'role': 'dev',
          'handle': 'dev',
          'name': '主程',
        }),
      ];
      final handoffs = [
        BotGroupHandoffItem.fromJson({
          'botId': 'dev-1',
          'name': '主程',
          'task': '实现登录态校验',
        }),
      ];
      final live = [
        BotGroupLiveActivityModel.fromJson({
          'botId': 'dev-1',
          'botName': '主程',
          'status': 'running',
          'label': '编码中',
          'sourceMessageSeqs': [10],
        }),
      ];
      final completedMsg = [
        BotGroupMessageModel.fromJson({
          'seq': 11,
          'senderType': 'bot',
          'senderBotId': 'dev-1',
          'senderName': '主程',
          'kind': 'chat',
          'content': '已完成登录态校验',
          'meta': {
            'sourceMessageSeqs': [10],
          },
        }),
      ];

      var completed = false;
      late StateSetter outerSetState;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: StatefulBuilder(
              builder: (context, setState) {
                outerSetState = setState;
                return BotGroupDelegationCards(
                  senderName: 'PM',
                  dispatchSeq: 10,
                  handoffs: handoffs,
                  members: members,
                  messages: completed ? completedMsg : const [],
                  liveActivities: completed ? const [] : live,
                );
              },
            ),
          ),
        ),
      );

      // 进行中默认展开
      expect(find.text('实现登录态校验'), findsOneWidget);

      // 切换为已完成，600ms 后自动折叠
      outerSetState(() => completed = true);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 650));
      await tester.pumpAndSettle();
      expect(find.text('实现登录态校验'), findsNothing);
      expect(find.text('已完成'), findsOneWidget);
    });

    testWidgets('输入栏空态无红色停止钮，且快捷 @ 条与 @ 候选浮层互斥', (tester) async {
      final controller = TextEditingController();
      final members = [
        BotGroupMemberModel.fromJson({
          'botId': 'dev-1',
          'role': 'dev',
          'handle': 'dev',
          'name': '主程',
          'canSteer': true,
          'available': true,
        }),
      ];

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: BotGroupComposerBar(
              controller: controller,
              members: members,
              hintText: '输入消息…',
              submitting: false,
              onSubmit: () {},
            ),
          ),
        ),
      );

      // 无停止图标，且已去除输入框上方冗余角色行，输入 @ 仍正常呼出候选浮层
      expect(find.byIcon(Icons.stop_rounded), findsNothing);
      expect(find.byKey(const ValueKey('botgroup-quick-mention-strip')), findsNothing);

      controller.text = '@';
      await tester.pump();
      expect(find.byKey(const ValueKey('botgroup-mention-popup')), findsOneWidget);
      expect(find.byKey(const ValueKey('botgroup-quick-mention-strip')), findsNothing);
    });

    testWidgets('实时流 Sheet 支持 3 秒二次确认打断与敏感操作审批闭环', (tester) async {
      String? interruptedBotId;
      String? resolvedDecision;

      final snapshot = ValueNotifier(
        BotGroupLiveSheetSnapshot(
          activities: [
            BotGroupLiveActivityModel.fromJson({
              'botId': 'ops-1',
              'botName': '运维',
              'status': 'waiting_approval',
              'label': '等待审批',
              'sessionId': 'sess-ops',
              'pendingApproval': {
                'id': 'apr-1',
                'sessionId': 'sess-ops',
                'summary': 'rm -rf build/',
                'reason': '需要清理构建产物目录',
                'allowedDecisions': ['approved', 'always', 'rejected'],
              },
            }),
            BotGroupLiveActivityModel.fromJson({
              'botId': 'dev-1',
              'botName': '主程',
              'status': 'running',
              'label': '编译中',
              'sessionId': 'sess-dev',
            }),
          ],
          members: [
            BotGroupMemberModel.fromJson({
              'botId': 'ops-1',
              'role': 'ops',
              'handle': 'ops',
              'name': '运维',
            }),
            BotGroupMemberModel.fromJson({
              'botId': 'dev-1',
              'role': 'dev',
              'handle': 'dev',
              'name': '主程',
            }),
          ],
          tracesBySession: const <String, BotGroupLiveTrace>{},
        ),
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Builder(
              builder: (context) => FilledButton(
                onPressed: () => showBotGroupLiveSheet(
                  context,
                  snapshotListenable: snapshot,
                  onFocusSessionChanged: (_) {},
                  onInterrupt: ({botId}) async {
                    interruptedBotId = botId;
                  },
                  onResolveApproval: (sid, aid, d) async {
                    resolvedDecision = d;
                  },
                ),
                child: const Text('打开实时流'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('打开实时流'));
      await tester.pumpAndSettle();

      // 验证敏感操作审批卡与三种决策按钮
      expect(find.text('rm -rf build/'), findsOneWidget);
      final alwaysBtn = find.byKey(const ValueKey('botgroup-approval-always-apr-1'));
      await tester.ensureVisible(alwaysBtn);
      await tester.tap(alwaysBtn);
      await tester.pumpAndSettle();
      expect(resolvedDecision, 'always');

      // 单成员二次确认打断
      await tester.tap(find.byKey(const ValueKey('botgroup-live-interrupt-bot-ops-1')));
      await tester.pump();
      expect(interruptedBotId, isNull);
      expect(find.text('确认打断？'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('botgroup-live-interrupt-bot-ops-1')));
      await tester.pumpAndSettle();
      expect(interruptedBotId, 'ops-1');

      // 清理定时器
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });

    testWidgets('BotGroupDetailScreen 展平独立接手消息、联动 Steer 预告条并支持长按菜单', (
      tester,
    ) async {
      const auth = AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'tester',
        token: 'tok',
      );
      final group = BotGroupModel.fromJson({
        'id': 'g-parity',
        'name': '体验对齐群',
        'members': [
          {
            'botId': 'dev-1',
            'role': 'dev',
            'handle': 'dev',
            'name': '主程',
            'canSteer': true,
          },
          {
            'botId': 'ux-1',
            'role': 'specialist',
            'handle': 'ux',
            'name': '交互专家',
            'canSteer': false,
          },
        ],
      });
      final timeline = BotGroupTimelineResponse.fromJson({
        'group': {
          'id': 'g-parity',
          'name': '体验对齐群',
          'members': [
            {
              'botId': 'dev-1',
              'role': 'dev',
              'handle': 'dev',
              'name': '主程',
              'canSteer': true,
            },
            {
              'botId': 'ux-1',
              'role': 'specialist',
              'handle': 'ux',
              'name': '交互专家',
              'canSteer': false,
            },
          ],
        },
        'messages': [
          {
            'seq': 1,
            'id': 'u-1',
            'groupId': 'g-parity',
            'senderType': 'user',
            'senderName': '管理员',
            'kind': 'chat',
            'content': '请帮忙检查登录页交互',
            'meta': {
              'steeredBotIds': ['dev-1'],
              'claims': [
                {
                  'botId': 'dev-1',
                  'handle': 'dev',
                  'name': '主程',
                  'note': '已被中途追加接管，不应重复展平',
                },
                {
                  'botId': 'ux-1',
                  'handle': 'ux',
                  'name': '交互专家',
                  'note': '我来梳理登录交互走查项',
                },
              ],
            },
          },
          {
            'seq': 2,
            'id': 'b-2',
            'groupId': 'g-parity',
            'senderType': 'bot',
            'senderBotId': 'ux-1',
            'senderName': '交互专家',
            'kind': 'chat',
            'content': '已整理好交互建议，请拍板',
            'meta': {
              'askUser': true,
              'askUserQuestion': '是否采用密码+验证码双入口？\n1. 采用双入口\n2. 仅保留验证码',
            },
          },
        ],
        'latestSeq': 2,
        'hasMore': false,
        'liveActivities': [
          {
            'botId': 'dev-1',
            'botName': '主程',
            'status': 'running',
            'label': '正在修改登录校验',
            'sessionId': 'sess-dev-1',
          },
        ],
      });

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: BotGroupDetailScreen(
            config: auth,
            initialGroup: group,
            fetchTimeline: ({beforeSeq, afterSeq}) async => timeline,
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 200));

      // 1. ux-1 展平为独立左对齐接手消息；dev-1 因在 steeredBotIds 中被过滤不重复生成接手消息
      expect(find.byKey(const ValueKey('botgroup-claim-msg-1-ux-1')), findsOneWidget);
      expect(find.byKey(const ValueKey('botgroup-claim-msg-1-dev-1')), findsNothing);
      expect(find.text('已中途追加给 @主程'), findsOneWidget);

      // 2. Ask 卡片正确解析选项
      expect(find.byKey(const ValueKey('botgroup-ask-option-1')), findsOneWidget);
      expect(find.text('采用双入口'), findsOneWidget);

      // 3. 输入框内输入 @主程 选中正在运行的 @主程 -> 联动浮现 Steer 预告条
      await tester.enterText(
        find.byKey(const ValueKey('botgroup-composer-text-field')),
        '@主程 ',
      );
      await tester.pump();
      expect(find.byKey(const ValueKey('botgroup-steer-preview-bar')), findsOneWidget);
      expect(find.textContaining('中途追加（不中断当前工作）'), findsOneWidget);

      // 4. 长按消息正文触发局部自由划词选区，点击选区菜单「更多操作」或头部操作按钮弹出快捷菜单（含复制全文、@追问、打开拍板面板）
      await tester.longPress(find.text('已整理好交互建议，请拍板'));
      await tester.pumpAndSettle();
      expect(find.byType(SelectableRegion), findsWidgets);
      expect(find.text('更多操作'), findsOneWidget);
      await tester.tap(find.text('更多操作'));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('botgroup-msg-menu-2')), findsOneWidget);
      expect(find.text('复制全文'), findsOneWidget);
      expect(find.text('@ 交互专家 追问'), findsOneWidget);
      expect(find.text('打开拍板面板'), findsOneWidget);

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });

    testWidgets('待拍板 Ask 滚出视口时悬浮条保持正常宽度与底部定位且不阻塞列表滚动', (
      tester,
    ) async {
      const auth = AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'tester',
        token: 'tok',
      );
      final group = BotGroupModel.fromJson({
        'id': 'g-offscreen-ask',
        'name': '悬浮条回归群',
        'members': [
          {'botId': 'ops-1', 'role': 'ops', 'handle': 'ops', 'name': '运维'},
          {'botId': 'pm-1', 'role': 'lead', 'handle': 'pm', 'name': 'PM'},
        ],
      });
      final messages = <Map<String, dynamic>>[
        {
          'seq': 1,
          'id': 'm1',
          'groupId': 'g-offscreen-ask',
          'senderType': 'user',
          'senderName': '管理员',
          'kind': 'chat',
          'content': '开始任务',
        },
        {
          'seq': 2,
          'id': 'm2',
          'groupId': 'g-offscreen-ask',
          'senderType': 'bot',
          'senderBotId': 'ops-1',
          'senderName': '运维',
          'senderRole': 'ops',
          'kind': 'chat',
          'content': '请选择发布方案',
          'meta': {
            'askUser': true,
            'askUserQuestion': '请选择发布方案：',
            'askUserOptions': ['方案 1：灰度发布', '方案 2：暂缓'],
          },
        },
        for (var i = 3; i <= 10; i++)
          {
            'seq': i,
            'id': 'm$i',
            'groupId': 'g-offscreen-ask',
            'senderType': 'bot',
            'senderBotId': 'pm-1',
            'senderName': 'PM',
            'senderRole': 'lead',
            'kind': 'chat',
            'content': '第 $i 条消息\n' * 6,
          },
      ];

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: BotGroupDetailScreen(
            config: auth,
            initialGroup: group,
            fetchTimeline: ({beforeSeq, afterSeq}) async =>
                BotGroupTimelineResponse.fromJson({
              'group': {
                'id': 'g-offscreen-ask',
                'name': '悬浮条回归群',
                'members': [
                  {'botId': 'ops-1', 'role': 'ops', 'handle': 'ops', 'name': '运维'},
                  {'botId': 'pm-1', 'role': 'lead', 'handle': 'pm', 'name': 'PM'},
                ],
              },
              'messages': messages,
              'latestSeq': 10,
              'hasMore': false,
            }),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final stripFinder = find.byKey(const ValueKey('botgroup-pending-ask-strip'));
      expect(stripFinder, findsOneWidget);
      final rect = tester.getRect(stripFinder);
      expect(rect.width, greaterThan(200));
      expect(rect.top, greaterThan(300));

      // 验证悬浮覆盖层不阻塞下方列表滚动
      await tester.drag(find.byType(ListView).first, const Offset(0, 300));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('botgroup-jump-bottom-btn')),
        findsOneWidget,
      );

      // 点击「去拍板」打开总览确认面板
      await tester.tap(find.byKey(const ValueKey('botgroup-pending-ask-open-btn')));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('botgroup-ask-overview-sheet')),
        findsOneWidget,
      );

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });

    testWidgets('Ask 卡内原地确认在发送回调抛异常时保留选中项与错误提示，不永久锁死', (
      tester,
    ) async {
      var attempt = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: BotGroupAskUserCard(
              question: '请选择：\n1. 方案 A\n2. 方案 B',
              resolved: false,
              onConfirmReply: (_) async {
                attempt += 1;
                if (attempt == 1) {
                  throw StateError('network failed');
                }
                return true;
              },
              onPrefillReply: (_) {},
            ),
          ),
        ),
      );

      await tester.tap(find.byKey(const ValueKey('botgroup-ask-option-1')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('botgroup-ask-inline-send-btn')));
      await tester.pumpAndSettle();

      expect(find.text('发送失败，请重试或补充说明'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('botgroup-ask-inline-actions')),
        findsOneWidget,
      );

      // 失败后可继续点重试发送成功
      await tester.tap(find.byKey(const ValueKey('botgroup-ask-inline-send-btn')));
      await tester.pumpAndSettle();
      expect(attempt, 2);
      expect(
        find.byKey(const ValueKey('botgroup-ask-inline-actions')),
        findsNothing,
      );
    });

    testWidgets('BotGroup 消息头与接手/委派卡展示推理级别与 toks / tok/s', (
      tester,
    ) async {
      const auth = AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'tester',
        token: 'tok',
      );
      final members = [
        BotGroupMemberModel.fromJson({
          'botId': 'dev-1',
          'role': 'dev',
          'handle': 'claude',
          'name': '前端研发',
          'provider': 'codex',
          'model': 'gpt-5.4',
          'reasoningEffort': 'high',
        }),
        BotGroupMemberModel.fromJson({
          'botId': 'pm-1',
          'role': 'lead',
          'handle': 'pm',
          'name': '产品经理',
          'provider': 'claude',
          'model': 'claude-opus-4-6',
          'reasoningEffort': 'default',
        }),
      ];
      final timeline = BotGroupTimelineResponse.fromJson({
        'group': {
          'id': 'g-meta',
          'name': '元信息展示群',
          'members': [
            {
              'botId': 'dev-1',
              'role': 'dev',
              'handle': 'claude',
              'name': '前端研发',
              'provider': 'codex',
              'model': 'gpt-5.4',
              'reasoningEffort': 'high',
            },
            {
              'botId': 'pm-1',
              'role': 'lead',
              'handle': 'pm',
              'name': '产品经理',
              'provider': 'claude',
              'model': 'claude-opus-4-6',
              'reasoningEffort': 'default',
            },
          ],
        },
        'messages': [
          {
            'seq': 1,
            'id': 'u-1',
            'groupId': 'g-meta',
            'senderType': 'user',
            'senderName': '管理员',
            'kind': 'chat',
            'content': '检查一下',
            'meta': {
              'claims': [
                {
                  'botId': 'dev-1',
                  'handle': 'claude',
                  'name': '前端研发',
                  'note': '已接手核对',
                },
              ],
            },
          },
          {
            'seq': 2,
            'id': 'b-2',
            'groupId': 'g-meta',
            'senderType': 'bot',
            'senderBotId': 'dev-1',
            'senderName': '前端研发',
            'senderRole': 'dev',
            'senderModel': 'gpt-5.4',
            'senderReasoningEffort': 'xhigh',
            'kind': 'chat',
            'content': '已补齐元信息显示。',
            'meta': {
              'usage': {
                'inputTokens': 10000,
                'outputTokens': 2340,
                'cachedInputTokens': 8000,
                'totalTokens': 12340,
                'durationMs': 4200,
                'tokensPerSecond': 42.5,
              },
            },
          },
          {
            'seq': 3,
            'id': 'b-3',
            'groupId': 'g-meta',
            'senderType': 'bot',
            'senderBotId': 'pm-1',
            'senderName': '产品经理',
            'senderRole': 'lead',
            'senderModel': 'claude-opus-4-6',
            'senderReasoningEffort': 'default',
            'kind': 'chat',
            'content': '同步委派跟进。',
            'meta': {
              'handoffs': [
                {
                  'botId': 'dev-1',
                  'handle': 'claude',
                  'name': '前端研发',
                  'task': '核对移动端展示',
                },
              ],
            },
          },
        ],
        'latestSeq': 3,
        'hasMore': false,
      });

      expect(members[0].reasoningEffort, 'high');
      expect(members[1].reasoningEffort, 'default');
      expect(timeline.messages[1].senderReasoningEffort, 'xhigh');
      expect(timeline.messages[1].usage?.totalTokens, 12340);
      expect(timeline.messages[1].usage?.tokensPerSecond, 42.5);

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: BotGroupDetailScreen(
            config: auth,
            initialGroup: BotGroupModel(
              id: 'g-meta',
              name: '元信息展示群',
              members: members,
            ),
            fetchTimeline: ({beforeSeq, afterSeq}) async => timeline,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 接手卡片展示成员模型与推理强度（gpt-5.4 · High）
      expect(find.text('gpt-5.4 · High'), findsWidgets);
      // 发言气泡使用快照推理强度（Extra High）并展示 toks 与 tok/s
      expect(find.text('gpt-5.4 · Extra High'), findsOneWidget);
      expect(find.byKey(const ValueKey('botgroup-msg-usage-2')), findsOneWidget);
      expect(find.text('12.3k tok · 42.5 tok/s'), findsOneWidget);
      // default 推理强度不展示冗余档位标签
      expect(find.text('claude-opus-4-6'), findsOneWidget);
      expect(find.textContaining('claude-opus-4-6 · default'), findsNothing);

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });

    testWidgets('群详情页铺底 AppAmbientBackground、移除顶部定时条并收敛状态到更多菜单', (
      tester,
    ) async {
      const auth = AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'admin',
        token: 'tok',
      );
      final group = BotGroupModel.fromJson({
        'id': 'g-ambient',
        'name': '背景与定时收敛群',
        'members': [
          {'botId': 'pm-1', 'role': 'lead', 'handle': 'pm', 'name': 'PM'},
        ],
        'scheduleSummary': {
          'activeCount': 2,
          'runningCount': 1,
          'nextRunAt': '2026-12-09T14:30:00.000Z',
        },
      });
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: BotGroupDetailScreen(
            config: auth,
            initialGroup: group,
            fetchTimeline: ({beforeSeq, afterSeq}) async =>
                BotGroupTimelineResponse(
                  group: group,
                  messages: const [],
                  latestSeq: 0,
                  hasMore: false,
                ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byType(AppAmbientBackground), findsOneWidget);
      expect(find.byType(TargetScheduleStatusStrip), findsNothing);
      expect(find.byKey(const ValueKey('botgroup-more-running-dot')), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('botgroup-more-button')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('botgroup-schedules-button')), findsOneWidget);
      expect(find.text('运行中 · 1'), findsOneWidget);

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });
  });
}
