import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/services/chat_background_settings_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_layout_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_card.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_parser.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_editor_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_workflow_cards.dart';
import 'package:remote_vibecoding_mobile/widgets/motion/hold_to_confirm_button.dart';

void main() {
  tearDown(() {
    ServiceRegistry.chatBackgroundSettings.resetForTesting();
  });

  group('parseAskOptionDisplay', () {
    test('识别推荐前缀/后缀并正确按非 URL/时间的分隔符切分主副标题', () {
      final recDash = parseAskOptionDisplay(
        '推荐方案：单胶囊内嵌横向头像叠放组 —— 所有头像聚在最左水平齐平叠放',
      );
      expect(recDash.isRecommended, isTrue);
      expect(recDash.title, '单胶囊内嵌横向头像叠放组');
      expect(recDash.subtitle, '所有头像聚在最左水平齐平叠放');

      final recBracket = parseAskOptionDisplay(
        '全套升级（推荐）：轻透去黑箱 + 已拍板单行折叠',
      );
      expect(recBracket.isRecommended, isTrue);
      expect(recBracket.title, '全套升级');
      expect(recBracket.subtitle, '轻透去黑箱 + 已拍板单行折叠');

      final recEnglish = parseAskOptionDisplay(
        '(Recommended) Keep single pill — No stacked offset',
      );
      expect(recEnglish.isRecommended, isTrue);
      expect(recEnglish.title, 'Keep single pill');
      expect(recEnglish.subtitle, 'No stacked offset');

      // URL 协议与 HH:MM 时间冒号不得被误切分
      final urlAndTime = parseAskOptionDisplay(
        '在 12:30 发布 https://dl.rcodex.org/app.apk：仅交付测试链接',
      );
      expect(urlAndTime.isRecommended, isFalse);
      expect(urlAndTime.title, '在 12:30 发布 https://dl.rcodex.org/app.apk');
      expect(urlAndTime.subtitle, '仅交付测试链接');

      final pureUrl = parseAskOptionDisplay(
        '直接访问 https://dl.rcodex.org/rCodex-latest.apk 并于 09:45 验收',
      );
      expect(pureUrl.title, '直接访问 https://dl.rcodex.org/rCodex-latest.apk 并于 09:45 验收');
      expect(pureUrl.subtitle, isNull);
    });
  });

  group('BotGroupAskUserCard 方案 1 轻透与原地确认', () {
    Widget wrapCard({
      required bool dark,
      required Widget child,
      bool disableAnimations = false,
    }) {
      return MaterialApp(
        theme: dark ? AppThemeFactory.warmCharcoal() : AppThemeFactory.warmPaper(),
        home: MediaQuery(
          data: MediaQueryData(
            size: const Size(390, 844),
            disableAnimations: disableAnimations,
          ),
          child: Scaffold(body: child),
        ),
      );
    }

    testWidgets('四象限半透明底色与描边准确响应壁纸状态且无 BackdropFilter', (
      tester,
    ) async {
      final darkTokens =
          AppThemeFactory.warmCharcoal().extension<AppThemeTokens>()!;
      final lightTokens =
          AppThemeFactory.warmPaper().extension<AppThemeTokens>()!;

      Widget buildPending() => BotGroupAskUserCard(
        question: '请选择发版策略：',
        options: const ['推荐方案：仅保留最新稳定包', '全量重编双架构'],
        senderName: 'PM',
        resolved: false,
        onConfirmReply: (_) async => true,
        onPrefillReply: (_) {},
      );

      // 1) 暗色 × 有壁纸
      ServiceRegistry.chatBackgroundSettings.resetForTesting(
        dark: const ChatBackgroundConfig(
          kind: ChatBackgroundKind.dynamicGlow,
          presetId: 'dynamic_aurora_silk',
        ),
      );
      await tester.pumpWidget(wrapCard(dark: true, child: buildPending()));
      await tester.pump();
      expect(find.byType(BackdropFilter), findsNothing);
      var cardBox = tester
          .widget<Container>(find.byKey(const ValueKey('botgroup-ask-user-card')))
          .decoration! as BoxDecoration;
      expect(
        cardBox.color,
        Color.alphaBlend(
          darkTokens.warning.withValues(alpha: 0.05),
          darkTokens.pageBackground,
        ).withValues(alpha: 0.40),
      );

      // 2) 暗色 × 纯色
      ServiceRegistry.chatBackgroundSettings.resetForTesting();
      await tester.pumpWidget(wrapCard(dark: true, child: buildPending()));
      await tester.pumpAndSettle();
      cardBox = tester
          .widget<Container>(find.byKey(const ValueKey('botgroup-ask-user-card')))
          .decoration! as BoxDecoration;
      expect(
        cardBox.color,
        Color.alphaBlend(
          darkTokens.warning.withValues(alpha: 0.045),
          darkTokens.surfaceRaised,
        ).withValues(alpha: 0.62),
      );

      // 3) 亮色 × 有壁纸
      ServiceRegistry.chatBackgroundSettings.resetForTesting(
        light: const ChatBackgroundConfig(
          kind: ChatBackgroundKind.dynamicGlow,
          presetId: 'luminous_aurora',
        ),
      );
      await tester.pumpWidget(wrapCard(dark: false, child: buildPending()));
      await tester.pumpAndSettle();
      cardBox = tester
          .widget<Container>(find.byKey(const ValueKey('botgroup-ask-user-card')))
          .decoration! as BoxDecoration;
      expect(cardBox.color, Colors.white.withValues(alpha: 0.68));

      // 4) 亮色 × 纯色
      ServiceRegistry.chatBackgroundSettings.resetForTesting();
      await tester.pumpWidget(wrapCard(dark: false, child: buildPending()));
      await tester.pumpAndSettle();
      cardBox = tester
          .widget<Container>(find.byKey(const ValueKey('botgroup-ask-user-card')))
          .decoration! as BoxDecoration;
      expect(
        cardBox.color,
        Color.alphaBlend(
          lightTokens.warning.withValues(alpha: 0.035),
          lightTokens.surface,
        ).withValues(alpha: 0.94),
      );
    });

    testWidgets('推荐徽章、高危长按蓄力按钮、自定义输入互斥与减弱动画兼容', (tester) async {
      final sent = <String>[];
      await tester.pumpWidget(
        wrapCard(
          dark: true,
          disableAnimations: true,
          child: BotGroupAskUserCard(
            question: '请确认上线动作：',
            options: const [
              '推荐方案：构建测试 APK — 仅交付局域网链接',
              '正式发布 npm 包：推送并对外发布',
            ],
            senderName: 'Ops',
            resolved: false,
            onConfirmReply: (reply) async {
              sent.add(reply);
              return true;
            },
            onPrefillReply: (_) {},
          ),
        ),
      );

      expect(find.text('构建测试 APK'), findsOneWidget);
      expect(find.text('仅交付局域网链接'), findsOneWidget);
      expect(find.text('推荐'), findsOneWidget);
      expect(find.text('高危'), findsOneWidget);

      // 打开自定义回复后点击预设项，二者互斥自动收敛
      await tester.tap(find.byKey(const ValueKey('botgroup-ask-custom-option-btn')));
      await tester.pump();
      expect(find.byKey(const ValueKey('botgroup-ask-custom-input')), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('botgroup-ask-option-2')));
      await tester.pump();
      expect(find.byKey(const ValueKey('botgroup-ask-custom-input')), findsNothing);
      expect(find.byType(HoldToConfirmButton), findsOneWidget);

      // 再点自定义回复会清除选项选中并收起操作条
      await tester.tap(find.byKey(const ValueKey('botgroup-ask-custom-option-btn')));
      await tester.pump();
      expect(
        find.byKey(const ValueKey('botgroup-ask-inline-actions')),
        findsNothing,
      );
      expect(find.byKey(const ValueKey('botgroup-ask-custom-input')), findsOneWidget);
    });

    testWidgets('BotGroupMessageCard 从后续用户回复提取已拍板摘要传入折叠行', (
      tester,
    ) async {
      final askMsg = BotGroupMessageModel.fromJson({
        'seq': 10,
        'groupId': 'g-1',
        'senderType': 'bot',
        'senderName': 'UI 专家',
        'content': '请确认卡片改版方案',
        'createdAt': '2026-12-10T10:00:00Z',
        'meta': {
          'askUser': true,
          'askUserQuestion': '请选择改版方案：',
          'askUserOptions': ['方案 1：全套升级', '方案 2：仅换色'],
        },
      });
      final userReply = BotGroupMessageModel.fromJson({
        'seq': 11,
        'groupId': 'g-1',
        'senderType': 'user',
        'senderName': '水牛',
        'content': '选择方案 1：全套升级\n补充备注',
        'createdAt': '2026-12-10T10:01:00Z',
      });

      await tester.pumpWidget(
        wrapCard(
          dark: true,
          child: BotGroupMessageCard(
            message: askMsg,
            allMessages: [askMsg, userReply],
            lastUserMessageSeq: 11,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('botgroup-ask-resolved-row')), findsOneWidget);
      expect(find.text(' · 选择方案 1：全套升级'), findsOneWidget);
    });

    testWidgets('BotGroupPendingAskFloatingStrip 控宽 ≤296dp 且暗色按钮使用 onDarkAction 对比度', (
      tester,
    ) async {
      final darkTheme = AppThemeFactory.warmCharcoal();
      final darkTokens = darkTheme.extension<AppThemeTokens>()!;

      await tester.pumpWidget(
        MaterialApp(
          theme: darkTheme,
          home: MediaQuery(
            data: const MediaQueryData(size: Size(412, 892)),
            child: Scaffold(
              body: Align(
                alignment: Alignment.bottomCenter,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: BotGroupPendingAskFloatingStrip(
                    question: '这是一条非常长非常长的待拍板问题标题用于验证胶囊控宽截断效果是否生效',
                    onLocate: () {},
                    onOpenSheet: () {},
                  ),
                ),
              ),
            ),
          ),
        ),
      );

      final stripRect = tester.getRect(
        find.byKey(const ValueKey('botgroup-pending-ask-strip')),
      );
      expect(stripRect.height, closeTo(36, 0.01));
      expect(stripRect.width, lessThanOrEqualTo(296.0));
      expect(stripRect.left, closeTo(16, 0.01));

      final btn = tester.widget<FilledButton>(
        find.byKey(const ValueKey('botgroup-pending-ask-open-btn')),
      );
      final fg = btn.style?.foregroundColor?.resolve({});
      expect(fg, darkTokens.onDarkAction);
    });

    testWidgets('BotGroupPendingAskFloatingStrip 拆分为互不重叠的两个 >=44dp 热区且上下边缘点击准确分流', (
      tester,
    ) async {
      var locateTaps = 0;
      var openTaps = 0;

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Align(
              alignment: Alignment.bottomLeft,
              child: BotGroupPendingAskFloatingStrip(
                question: '请确认热区拆分是否准确',
                onLocate: () => locateTaps += 1,
                onOpenSheet: () => openTaps += 1,
              ),
            ),
          ),
        ),
      );

      final locateFinder = find.byKey(const ValueKey('botgroup-pending-ask-locate'));
      final openFinder = find.byKey(const ValueKey('botgroup-pending-ask-open-btn'));
      final locateRect = tester.getRect(locateFinder);
      final openRect = tester.getRect(openFinder);

      expect(locateRect.height, greaterThanOrEqualTo(44));
      expect(openRect.width, greaterThanOrEqualTo(44));
      expect(openRect.height, greaterThanOrEqualTo(44));
      expect(locateRect.right, lessThanOrEqualTo(openRect.left + 0.01));

      // 点击「去拍板」按钮上边缘与下边缘应触发打开而非定位
      await tester.tapAt(Offset(openRect.center.dx, openRect.top + 1));
      await tester.tapAt(Offset(openRect.center.dx, openRect.bottom - 1));
      expect(openTaps, 2);
      expect(locateTaps, 0);

      // 点击左侧胶囊上边缘与下边缘应触发定位而非打开
      await tester.tapAt(Offset(locateRect.center.dx, locateRect.top + 1));
      await tester.tapAt(Offset(locateRect.center.dx, locateRect.bottom - 1));
      expect(locateTaps, 2);
      expect(openTaps, 2);
    });
  });

  testWidgets('BotGroupPendingUserMessageCard 发送失败操作按钮命中区域 >=44dp 且窄屏不溢出', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(300, 600));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: BotGroupPendingUserMessageCard(
            localId: 'pending-1',
            senderName: '管理员',
            content: '测试消息',
            createdAt: '2026-12-14T12:00:00Z',
            members: const [],
            failed: true,
            errorMessage: '网络超时请稍后重试并检查网关连接',
            onRetry: () {},
            onEditToDraft: () {},
            onDismiss: () {},
          ),
        ),
      ),
    );

    for (final keyName in [
      'botgroup-pending-retry-pending-1',
      'botgroup-pending-edit-pending-1',
      'botgroup-pending-dismiss-pending-1',
    ]) {
      final rect = tester.getRect(find.byKey(ValueKey(keyName)));
      expect(rect.width, greaterThanOrEqualTo(AppLayoutTokens.minimumTouchTarget));
      expect(rect.height, greaterThanOrEqualTo(AppLayoutTokens.minimumTouchTarget));
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('BotGroupLivePanel 暗色确认打断按钮使用 colorScheme.onError 且无白字低对比度', (
    tester,
  ) async {
    final darkTheme = AppThemeFactory.warmCharcoal();
    final notifier = ValueNotifier(
      BotGroupLiveSheetSnapshot(
        activities: const [
          BotGroupLiveActivityModel(
            botId: 'b1',
            botName: '前端研发',
            sessionId: 's1',
            status: 'running',
            label: '构建中',
          ),
          BotGroupLiveActivityModel(
            botId: 'b2',
            botName: '后端研发',
            sessionId: 's2',
            status: 'running',
            label: '测试中',
          ),
        ],
        members: const [
          BotGroupMemberModel(
            botId: 'b1',
            name: '前端研发',
            role: 'specialist',
            handle: 'claude',
          ),
          BotGroupMemberModel(
            botId: 'b2',
            name: '后端研发',
            role: 'specialist',
            handle: 'backend',
          ),
        ],
        tracesBySession: const {},
      ),
    );
    addTearDown(notifier.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: darkTheme,
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => showBotGroupLiveSheet(
                context,
                snapshotListenable: notifier,
                onFocusSessionChanged: (_) {},
                onResolveApproval: (_, _, _) async {},
                onInterrupt: ({botId}) async {},
              ),
              child: const Text('打开面板'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开面板'));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('botgroup-live-interrupt-all-btn')));
    await tester.pump();
    final interruptAllBtn = tester.widget<FilledButton>(
      find.byKey(const ValueKey('botgroup-live-interrupt-all-btn')),
    );
    expect(
      interruptAllBtn.style?.foregroundColor?.resolve({}),
      darkTheme.colorScheme.onError,
    );

    await tester.tap(find.byKey(const ValueKey('botgroup-live-interrupt-bot-b1')));
    await tester.pump();
    final interruptOneBtn = tester.widget<FilledButton>(
      find.byKey(const ValueKey('botgroup-live-interrupt-bot-b1')),
    );
    expect(
      interruptOneBtn.style?.foregroundColor?.resolve({}),
      darkTheme.colorScheme.onError,
    );
  });

  testWidgets('BotGroupEditorSheet 角色徽标与选中成员内层面板无额外描边', (tester) async {
    const config = AuthConfig(
      baseUrl: 'http://127.0.0.1:8787',
      username: 'tester',
      token: 'token',
    );
    final bots = [
      TaskBotModel.fromJson({
        'id': 'bot-1',
        'name': '设计专家',
        'provider': 'codex',
      }),
    ];
    final initialGroup = BotGroupModel.fromJson({
      'id': 'g-edit',
      'name': '设计群',
      'workspacePath': '/tmp/ws',
      'members': [
        {
          'botId': 'bot-1',
          'name': '设计专家',
          'role': 'lead',
          'handle': 'ui',
        },
      ],
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: BotGroupEditorSheet(
            config: config,
            availableBots: bots,
            initialGroup: initialGroup,
            onSubmitGroup: (_) async => initialGroup,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final badge = tester.widget<Container>(
      find.byKey(const ValueKey('botgroup-member-badge-bot-1')),
    );
    expect((badge.decoration! as BoxDecoration).border, isNull);

    await tester.tap(find.byKey(const ValueKey('botgroup-editor-member-row-bot-1')));
    await tester.pumpAndSettle();
    expect(find.text('设为群负责人'), findsOneWidget);
    final innerPanelFinder = find.ancestor(
      of: find.text('设为群负责人'),
      matching: find.byType(Container),
    );
    final innerPanels = tester.widgetList<Container>(innerPanelFinder);
    expect(
      innerPanels.any((c) {
        final deco = c.decoration;
        return deco is BoxDecoration &&
            deco.borderRadius == BorderRadius.circular(10) &&
            deco.border != null;
      }),
      isFalse,
    );
  });
}
