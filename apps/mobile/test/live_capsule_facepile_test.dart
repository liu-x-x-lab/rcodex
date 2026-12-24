import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/theme/app_system_ui.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_composer_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/motion/agent_avatar_badge.dart';
import 'package:remote_vibecoding_mobile/widgets/motion/neon_shimmer_text.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_avatar.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_composer_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_live_panel.dart';

void main() {
  const members = [
    BotGroupMemberModel(
      botId: 'b1',
      handle: 'fe',
      name: '前端研发',
      role: 'dev',
      available: true,
      avatar: TaskBotAvatarConfig(mascot: 'orca', palette: 'ocean'),
    ),
    BotGroupMemberModel(
      botId: 'b2',
      handle: 'be',
      name: '后端研发',
      role: 'dev',
      available: true,
      avatar: TaskBotAvatarConfig(mascot: 'fox', palette: 'amber'),
    ),
    BotGroupMemberModel(
      botId: 'b3',
      handle: 'ui',
      name: 'UI 专家',
      role: 'specialist',
      available: true,
      avatar: TaskBotAvatarConfig(mascot: 'owl', palette: 'iris'),
    ),
    BotGroupMemberModel(
      botId: 'b4',
      handle: 'qa',
      name: '测试把关',
      role: 'qa',
      available: true,
      avatar: TaskBotAvatarConfig(mascot: 'cat', palette: 'moss'),
    ),
  ];

  BotGroupLiveActivityModel makeAct(
    int index, {
    String status = 'running',
    String label = '校准底部间距与布局边界',
    String? startedAt,
  }) {
    final m = members[index];
    return BotGroupLiveActivityModel(
      botId: m.botId,
      botName: m.name,
      botAvatar: m.avatar,
      status: status,
      pendingApproval: status == 'waiting_approval'
          ? BotGroupPendingApprovalModel(
              id: 'approval-$index',
              sessionId: 'session-$index',
              summary: '审批操作',
            )
          : null,
      label: label,
      startedAt: startedAt,
    );
  }

  Widget wrapPhone(
    Widget child, {
    bool dark = false,
    bool disableAnimations = false,
  }) {
    return MediaQuery(
      data: MediaQueryData(
        size: const Size(390, 844),
        disableAnimations: disableAnimations,
      ),
      child: MaterialApp(
        theme: dark
            ? AppThemeFactory.warmCharcoal()
            : AppThemeFactory.warmPaper(),
        home: AppKeyboardVisibilityProvider(
          child: Scaffold(
            body: Align(alignment: Alignment.bottomLeft, child: child),
          ),
        ),
      ),
    );
  }

  testWidgets('BotGroupLiveCapsuleBar 单人态靠左控宽 ≤232dp、36dp高与44dp热区、局部刷新计时', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final baseNow = DateTime.utc(2026, 12, 10, 12, 0, 42);
    var fakeNow = baseNow;
    var tapCount = 0;

    await tester.pumpWidget(
      wrapPhone(
        BotGroupLiveCapsuleBar(
          activities: [
            makeAct(0, startedAt: '2026-12-10T12:00:00.000Z'),
          ],
          members: members,
          tracesBySession: const {},
          nowProvider: () => fakeNow,
          onTap: () => tapCount += 1,
        ),
      ),
    );
    await tester.pump();

    final pillRect = tester.getRect(
      find.byKey(const ValueKey('botgroup-live-capsule')),
    );
    final hitRect = tester.getRect(find.byType(BotGroupLiveCapsuleBar));

    expect(pillRect.left, closeTo(12, 1));
    expect(pillRect.height, closeTo(36, 0.1));
    expect(pillRect.width, inInclusiveRange(140, 232));
    expect(hitRect.height, greaterThanOrEqualTo(44));
    expect(find.text('详情'), findsNothing);
    expect(find.text('00:42'), findsOneWidget);
    expect(find.byType(AgentAvatarBadge), findsOneWidget);

    // 1 秒后仅局部更新计时文本
    fakeNow = baseNow.add(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('00:43'), findsOneWidget);

    // 点击外层 44dp 透明边缘区域（pillRect 上方 2dp，仍在 44dp 热区内）可触发，点击右侧空白不触发
    expect(pillRect.top - hitRect.top, greaterThanOrEqualTo(4));
    await tester.tapAt(Offset(pillRect.center.dx, pillRect.top - 2));
    await tester.pump();
    expect(tapCount, 1);

    await tester.tapAt(Offset(pillRect.right + 40, pillRect.center.dy));
    await tester.pump();
    expect(tapCount, 1);
  });

  testWidgets('BotGroupLiveCapsuleBar 2~3人与4+人 Facepile 水平齐平叠放、+N圆丸与>=3并发降载', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    // 3 人并发：<=252dp，展示 3 位协作中、右箭头与全部 3 枚头像，且降载关闭 AgentAvatarBadge 模糊环
    await tester.pumpWidget(
      wrapPhone(
        BotGroupLiveCapsuleBar(
          activities: [makeAct(0), makeAct(1), makeAct(2)],
          members: members,
          tracesBySession: const {},
          onTap: () {},
        ),
      ),
    );
    await tester.pump();

    final rect3 = tester.getRect(
      find.byKey(const ValueKey('botgroup-live-capsule')),
    );
    expect(rect3.height, closeTo(36, 0.1));
    expect(rect3.width, inInclusiveRange(164, 252));
    expect(find.text('3 位协作中'), findsOneWidget);
    expect(find.byIcon(Icons.chevron_right_rounded), findsOneWidget);
    expect(find.byType(AgentAvatarBadge), findsNothing);
    expect(find.byType(TaskBotAvatar), findsNWidgets(3));

    // 验证 3 个头像严格水平齐平（centerY 相同）且间距 15dp、左压右
    final avBoxes = find
        .descendant(
          of: find.byKey(const ValueKey('botgroup-live-capsule')),
          matching: find.byType(TaskBotAvatar),
        )
        .evaluate()
        .map((e) => (e.renderObject! as RenderBox))
        .toList();
    final avCenters = avBoxes
        .map((box) => box.localToGlobal(box.size.center(Offset.zero)))
        .toList()
      ..sort((a, b) => a.dx.compareTo(b.dx));
    expect(avCenters[0].dy, closeTo(avCenters[1].dy, 0.5));
    expect(avCenters[1].dy, closeTo(avCenters[2].dy, 0.5));
    expect(avCenters[1].dx - avCenters[0].dx, closeTo(15, 1.0));
    expect(avCenters[2].dx - avCenters[1].dx, closeTo(15, 1.0));

    // 4 人并发：<=256dp，前 2 头像 + '+2' 圆丸
    await tester.pumpWidget(
      wrapPhone(
        BotGroupLiveCapsuleBar(
          activities: [makeAct(0), makeAct(1), makeAct(2), makeAct(3)],
          members: members,
          tracesBySession: const {},
          onTap: () {},
        ),
        dark: true,
      ),
    );
    await tester.pump();

    final rect4 = tester.getRect(
      find.byKey(const ValueKey('botgroup-live-capsule')),
    );
    expect(rect4.width, inInclusiveRange(172, 256));
    expect(find.text('4 位协作中'), findsOneWidget);
    expect(find.text('+2'), findsOneWidget);
    expect(find.byType(TaskBotAvatar), findsNWidgets(2));
  });

  testWidgets('存在计划时仍优先展示待回答或审批入口', (tester) async {
    final planned = BotGroupLiveActivityModel.fromJson({
      'botId': 'b1', 'botName': '前端研发', 'status': 'running',
      'plan': {'steps': [{'step': '实现页面', 'status': 'in_progress'}]},
    });
    final input = BotGroupLiveActivityModel.fromJson({
      'botId': 'b3', 'botName': '测试把关', 'status': 'waiting_input',
      'pendingInput': {'id': 'q', 'status': 'pending', 'questions': [
        {'id': 'q1', 'question': '确认环境'},
      ]},
    });
    for (final pending in [input, makeAct(1, status: 'waiting_approval')]) {
      await tester.pumpWidget(wrapPhone(BotGroupLiveCapsuleBar(
        activities: [planned, pending, makeAct(3)],
        members: members, tracesBySession: const {}, onTap: () {},
      ), dark: true, disableAnimations: true));
      expect(find.text(pending == input ? '去回答' : '去审批'), findsOneWidget);
      expect(find.textContaining('份计划'), findsNothing);
      expect(find.byType(TaskBotAvatar), findsNWidgets(3));
    }
  });

  testWidgets('单个回答、混合待办与过期请求的胶囊文案和读屏一致', (tester) async {
    BotGroupLiveActivityModel input(String status) =>
        BotGroupLiveActivityModel.fromJson({
          'botId': 'b1',
          'botName': '前端研发',
          'status': 'waiting_input',
          'pendingInput': {
            'id': 'q',
            'status': status,
            'questions': [
              {'id': 'q1', 'question': '选择目标'},
            ],
          },
        });
    Future<void> show(List<BotGroupLiveActivityModel> activities) async {
      await tester.pumpWidget(
        wrapPhone(
          BotGroupLiveCapsuleBar(
            activities: activities,
            members: members,
            tracesBySession: const {},
            onTap: () {},
          ),
          dark: true,
          disableAnimations: true,
        ),
      );
      await tester.pump();
    }

    await show([input('pending')]);
    expect(find.text('待回答 · 前端研发'), findsOneWidget);
    expect(find.text('去回答'), findsOneWidget);
    expect(find.text('去审批'), findsNothing);
    expect(find.bySemanticsLabel(RegExp('待回答.*前端研发.*去回答')), findsWidgets);
    await show([input('pending'), makeAct(1, status: 'waiting_approval')]);
    expect(find.text('待处理 · 2'), findsOneWidget);
    expect(find.text('查看'), findsOneWidget);
    await show([input('expired'), makeAct(1, status: 'waiting_approval')]);
    expect(find.text('去回答'), findsNothing);
    expect(find.text('去审批'), findsOneWidget);
  });

  testWidgets('待审批最高优置顶首位且暗色/减弱动效适配正确', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      wrapPhone(
        BotGroupLiveCapsuleBar(
          activities: [
            makeAct(0, status: 'running'),
            makeAct(1, status: 'waiting_approval'),
            makeAct(2, status: 'running'),
          ],
          members: members,
          tracesBySession: const {},
          onTap: () {},
        ),
        dark: true,
        disableAnimations: true,
      ),
    );
    await tester.pump();

    final rectWait = tester.getRect(
      find.byKey(const ValueKey('botgroup-live-capsule')),
    );
    expect(rectWait.width, inInclusiveRange(172, 256));
    expect(find.text('待审批 · 后端研发'), findsOneWidget);
    expect(find.text('去审批'), findsOneWidget);
    expect(find.byType(NeonShimmerText), findsNothing);

    // 确认待审批成员（后端研发 / fox）在最左侧（dx 最小）
    final avatars = tester
        .widgetList<TaskBotAvatar>(find.byType(TaskBotAvatar))
        .toList();
    final leftmost = avatars.reduce((a, b) {
      final boxA = tester.getCenter(find.byWidget(a));
      final boxB = tester.getCenter(find.byWidget(b));
      return boxA.dx <= boxB.dx ? a : b;
    });
    expect(leftmost.avatar.mascot, 'fox');
  });

  testWidgets('BotGroupDispatchStatusCapsule 唤醒≤188dp、超时≤210dp 且热区≥44dp', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    var refreshed = false;
    await tester.pumpWidget(
      wrapPhone(
        const BotGroupDispatchStatusCapsule(
          label: '正在唤醒 2 位成员处理非常长的任务描述…',
          spinning: true,
        ),
      ),
    );
    await tester.pump();
    final wakingRect = tester.getRect(
      find.byKey(const ValueKey('botgroup-dispatch-capsule')),
    );
    expect(wakingRect.height, closeTo(36, 0.1));
    expect(wakingRect.width, inInclusiveRange(132, 188));

    await tester.pumpWidget(
      wrapPhone(
        BotGroupDispatchStatusCapsule(
          label: '暂未收到状态 · 点此刷新',
          spinning: false,
          timedOut: true,
          onTapRefresh: () => refreshed = true,
        ),
      ),
    );
    await tester.pump();
    final timeoutRect = tester.getRect(
      find.byKey(const ValueKey('botgroup-dispatch-capsule')),
    );
    expect(timeoutRect.width, inInclusiveRange(148, 210));
    await tester.tap(find.byKey(const ValueKey('botgroup-dispatch-capsule')));
    expect(refreshed, isTrue);
  });

  testWidgets('BotGroupComposerBar 左对齐 statusCapsule 且 @ 弹层展开时仅无待审批才让位隐藏', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final controller = TextEditingController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: BotGroupComposerBar(
              controller: controller,
              members: members,
              liveActivities: [makeAct(0)],
              statusCapsule: BotGroupLiveCapsuleBar(
                activities: [makeAct(0)],
                members: members,
                tracesBySession: const {},
                embedded: true,
                onTap: () {},
              ),
              hintText: '输入消息…',
              submitting: false,
              onSubmit: () {},
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    final surfaceRect = tester.getRect(
      find.byKey(const ValueKey('botgroup-composer-surface')),
    );
    final capsuleRect = tester.getRect(
      find.byKey(const ValueKey('botgroup-live-capsule')),
    );
    expect(capsuleRect.left, closeTo(surfaceRect.left, 1.5));
    expect(capsuleRect.width, lessThanOrEqualTo(232));

    // 聚焦输入框并输入 @ 展开候选弹层 -> 常规态胶囊让位隐藏
    await tester.tap(find.byKey(const ValueKey('botgroup-composer-text-field')));
    await tester.pump();
    controller.value = const TextEditingValue(
      text: '@',
      selection: TextSelection.collapsed(offset: 1),
    );
    await tester.pump();
    expect(find.byKey(const ValueKey('botgroup-mention-popup')), findsOneWidget);
    expect(find.byKey(const ValueKey('botgroup-live-capsule')), findsNothing);

    // 按 Escape 关闭弹层 -> 胶囊恢复
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();
    expect(find.byKey(const ValueKey('botgroup-mention-popup')), findsNothing);
    expect(find.byKey(const ValueKey('botgroup-live-capsule')), findsOneWidget);

    // 存在待审批时展开 @ 弹层 -> 仍保留待审批胶囊不隐藏
    controller.clear();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: BotGroupComposerBar(
              controller: controller,
              members: members,
              liveActivities: [makeAct(1, status: 'waiting_approval')],
              statusCapsule: BotGroupLiveCapsuleBar(
                activities: [makeAct(1, status: 'waiting_approval')],
                members: members,
                tracesBySession: const {},
                embedded: true,
                onTap: () {},
              ),
              hintText: '输入消息…',
              submitting: false,
              onSubmit: () {},
            ),
          ),
        ),
      ),
    );
    controller.value = const TextEditingValue(
      text: '@',
      selection: TextSelection.collapsed(offset: 1),
    );
    await tester.pump();
    expect(find.byKey(const ValueKey('botgroup-mention-popup')), findsOneWidget);
    expect(find.byKey(const ValueKey('botgroup-live-capsule')), findsOneWidget);
  });

  testWidgets('TaskBotComposerBar 左对齐 TaskBotLiveCapsuleBar 且 ≤218dp 无详情冗余', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final controller = TextEditingController();
    addTearDown(controller.dispose);
    final bot = TaskBotModel.fromJson({
      'id': 'bot-1',
      'name': '小助手',
      'provider': 'codex',
    });
    const activity = TaskBotLiveActivity(
      kind: 'task',
      status: 'running',
      label: '运行一个非常长需要省略的构建检查步骤',
      steps: [],
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: TaskBotComposerBar(
              controller: controller,
              hintText: '输入…',
              enabled: true,
              submitting: false,
              canInterrupt: true,
              interrupting: false,
              onSubmit: () {},
              onInterrupt: () {},
              liveCapsule: TaskBotLiveCapsuleBar(
                bot: bot,
                activity: activity,
                startedAt: DateTime.now().subtract(const Duration(seconds: 18)),
                embedded: true,
                onTap: () {},
              ),
              providerSelector: const SizedBox.shrink(),
              runtimeSelector: const SizedBox.shrink(),
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    final surfaceRect = tester.getRect(
      find.byKey(const ValueKey('taskbot-composer-surface')),
    );
    final capsuleRect = tester.getRect(
      find.byKey(const ValueKey('taskbot-live-capsule')),
    );
    expect(capsuleRect.left, closeTo(surfaceRect.left, 1.5));
    expect(capsuleRect.height, closeTo(36, 0.1));
    expect(capsuleRect.width, inInclusiveRange(136, 218));
    expect(find.text('详情'), findsNothing);
    expect(find.byIcon(Icons.chevron_right_rounded), findsNothing);
  });
}
