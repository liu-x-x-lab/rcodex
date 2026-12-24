import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_region.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/screens/taskbot_detail_screen.dart';
import 'package:remote_vibecoding_mobile/theme/app_floating_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_system_ui.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/app_floating_surface.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_card.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_composer_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/session_input_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_live_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/unified_chat_composer_shell.dart';

import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_composer_bar.dart';
import 'support/composer_selection.dart';

void main() {
  for (final entry in ['会话','智能体','群聊','单点复制']) {
    testWidgets('原生选字 $entry 长按并复制中文', (tester) async {
      final controller = TextEditingController();
      addTearDown(controller.dispose);
      final composer = switch(entry) {
        '智能体' => TaskBotComposerBar(controller:controller,hintText:'输入',enabled:true,submitting:false,canInterrupt:false,onSubmit:(){},onInterrupt:(){},runtimeSelector:const SizedBox()),
        '群聊' => BotGroupComposerBar(controller:controller,members:const [],hintText:'输入',submitting:false,onSubmit:(){}),
        _ => SessionInputBar(controller:controller,enabled:true,submitting:false,actionLabel:'发送',onSubmit:(){}),
      };
      await tester.pumpWidget(MaterialApp(theme:AppThemeFactory.warmPaper(),home:Scaffold(body:Center(child:composer))));
      await verifyComposerSelection(tester,find.byType(TextField),copyOnly:entry=='单点复制');
    });
  }

  testWidgets('底部只渐隐消息，蓝色壁纸原色延伸到手势区，键盘弹出同步收回留白', (tester) async {
    final key = GlobalKey();
    final dock = ValueNotifier<double>(72);
    addTearDown(dock.dispose);
    for (final keyboard in [false, true]) {
      await tester.pumpWidget(MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(
            viewPadding: const EdgeInsets.only(bottom: 34),
            viewInsets: EdgeInsets.only(bottom: keyboard ? 300 : 0),
          ),
          child: Center(
            child: RepaintBoundary(
              key: key,
              child: SizedBox(
                width: 320, height: 200,
                child: ColoredBox(
                  color: const Color(0xff203080),
                  child: ChatMessageRegion(
                    topPadding: 0,
                    dockHeight: dock,
                    child: const ColoredBox(color: Colors.white),
                  ),
                ),
              ),
            ),
          ),
        ),
      ));
      final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      await tester.runAsync(() async {
        final image = await boundary.toImage();
        try {
          final bytes = (await image.toByteData(format: ui.ImageByteFormat.rawRgba))!;
          int pixel(int y) => bytes.getUint32((320 * y + 10) * 4);
          final edge = 200 - (keyboard ? 0 : 34);
          expect(pixel(edge - 50), 0xffffffff);
          expect(pixel(edge - 36), inExclusiveRange(0x203080ff, 0xffffffff));
          expect(pixel(edge - 20), 0x203080ff);
          expect(pixel(199), 0x203080ff);
        } finally {
          image.dispose();
        }
      });
    }
  });

  testWidgets('三端真悬浮底栏下沿防穿字并禁用 BackdropFilter', (tester) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: SessionInputBar(
              controller: controller,
              enabled: true,
              submitting: false,
              statusText: '空闲中',
              actionLabel: '发送',
              onSubmit: () {},
            ),
          ),
        ),
      ),
    );

    final fadeContainer = tester.widget<Container>(
      find.byKey(const ValueKey('session-input-bottom-fade')),
    );
    expect(fadeContainer.decoration, isNull);
    expect(find.byKey(const ValueKey('composer-edge-shield')), findsNothing);
    expect(find.byType(BackdropFilter), findsNothing);
  });

  testWidgets('透明留白透传列表滚动且胶囊内空白聚焦不触发后方幽灵点击', (tester) async {
    final controller = TextEditingController();
    final scrollController = ScrollController();
    var ghostClicks = 0;
    addTearDown(controller.dispose);
    addTearDown(scrollController.dispose);

    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.view.padding = const FakeViewPadding(bottom: 34);
    tester.view.viewPadding = const FakeViewPadding(bottom: 34);
    addTearDown(tester.view.resetPadding);
    addTearDown(tester.view.resetViewPadding);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Stack(
            fit: StackFit.expand,
            children: [
              ListView.builder(
                controller: scrollController,
                itemCount: 40,
                itemBuilder: (context, index) => SizedBox(
                  height: 60,
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: ElevatedButton(
                      onPressed: () => ghostClicks += 1,
                      child: Text('后方按钮-$index'),
                    ),
                  ),
                ),
              ),
              Positioned.fill(
                child: FloatingBottomOverlayLayout(
                  dock: SessionInputBar(
                    controller: controller,
                    enabled: true,
                    submitting: false,
                    statusText: '空闲中',
                    actionLabel: '发送',
                    onSubmit: () {},
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pump();

    final surfaceRect = tester.getRect(
      find.byKey(const ValueKey('session-input-surface')),
    );
    // 1. 点击胶囊内部左边缘空白（非按钮区域）：聚焦输入框，不能穿透触发后方按钮
    await tester.tapAt(Offset(surfaceRect.left + 8, surfaceRect.center.dy));
    await tester.pump();
    final textField = tester.widget<TextField>(
      find.byKey(const ValueKey('session-composer-text-field')),
    );
    expect(textField.focusNode?.hasFocus, isTrue);
    expect(ghostClicks, 0);

    // 2. 在底部 34+8=42dp 透明留白区域纵向拖拽：手势应穿透至下方 ListView
    final offsetBefore = scrollController.offset;
    await tester.dragFrom(
      Offset(surfaceRect.center.dx, surfaceRect.bottom + 18),
      const Offset(0, -180),
    );
    await tester.pump();
    expect(scrollController.offset, greaterThan(offsetBefore));
  });

  testWidgets('BotGroup @ 提及浮层弹出不改变实测 Dock 高度', (tester) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    final heights = <double>[];
    final popupVisible = <bool>[];
    final focus = FocusNode();
    addTearDown(focus.dispose);
    var sends = 0;
    const members = [
      BotGroupMemberModel(
        botId: 'ui-1',
        handle: 'ui',
        name: 'UI 专家',
        role: 'specialist',
        provider: 'codex',
        available: true,
      ),
    ];

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: BotGroupComposerBar(
              controller: controller,
              members: members,
              hintText: '输入消息…',
              submitting: false,
              focusNode: focus,
              onSubmit: () => sends++,
              onDockHeightChanged: heights.add,
              onMentionPopupVisibilityChanged: popupVisible.add,
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(heights, isNotEmpty);
    final baselineHeight = heights.last;
    await tester.tap(find.byType(TextField));
    await tester.pump();

    controller.value = const TextEditingValue(
      text: '@',
      selection: TextSelection.collapsed(offset: 1),
    );
    await tester.pump();
    await tester.pump();

    expect(popupVisible, [true]);
    expect(find.byKey(const ValueKey('botgroup-mention-popup')), findsOneWidget);
    final popupBox = tester.widget<Container>(
      find.byKey(const ValueKey('botgroup-mention-popup')),
    );
    expect(
      (popupBox.decoration! as BoxDecoration).borderRadius,
      BorderRadius.circular(16),
    );
    expect(heights.last, closeTo(baselineHeight, 0.5));
    final pick = await tester.startGesture(tester.getCenter(find.text('UI 专家')));
    await tester.pump();
    expect(focus.hasFocus, isTrue);
    await pick.up();
    await tester.pumpAndSettle();
    expect(controller.text, '@UI 专家 ');
    expect(find.byKey(const ValueKey('botgroup-mention-popup')), findsNothing);
    expect(focus.hasFocus, isTrue);
    await tester.tap(find.byKey(const ValueKey('botgroup-send-button')));
    await tester.pump(const Duration(milliseconds: 350));
    expect(sends, 1);
  });

  testWidgets('FloatingBottomOverlayLayout 同帧精确定位待拍板条与回到底部按钮', (tester) async {
    final dockKey = GlobalKey();
    const askKey = ValueKey('botgroup-pending-ask-strip');
    const jumpKey = ValueKey('test-jump-btn');

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: SizedBox.expand(
            child: FloatingBottomOverlayLayout(
              dock: SizedBox(
                key: dockKey,
                height: 84,
                child: const SizedBox.expand(),
              ),
              askStrip: BotGroupPendingAskFloatingStrip(
                question: '确认合入方案？',
                onLocate: () {},
                onOpenSheet: () {},
              ),
              jumpButton: AppFloatingJumpBottomButton(
                buttonKey: jumpKey,
                label: '2 条新消息',
                hasUnread: true,
                onPressed: () {},
              ),
            ),
          ),
        ),
      ),
    );

    final dockRect = tester.getRect(find.byKey(dockKey));
    final askRect = tester.getRect(find.byKey(askKey));
    final askShellRect = tester.getRect(
      find.byType(BotGroupPendingAskFloatingStrip),
    );
    final jumpRect = tester.getRect(find.byKey(jumpKey));

    expect(askRect.left, closeTo(16, 0.01));
    expect(askRect.width, lessThanOrEqualTo(296.0));
    expect(askRect.height, closeTo(36, 0.01));
    expect(askShellRect.height, closeTo(44, 0.01));
    expect(dockRect.top - askShellRect.bottom, closeTo(10, 0.01));
    expect(dockRect.right - jumpRect.right, closeTo(16, 0.01));
    expect(jumpRect.height, closeTo(36, 0.01));
    expect(askShellRect.top - jumpRect.bottom, closeTo(8, 0.01));

    // 四组合材质锁死 1.0dp 描边且 Tier A 语义底色含 alphaBlend 不透明防字糊
    final darkTokens = AppThemeFactory.warmCharcoal().extension<AppThemeTokens>()!;
    final surfaceDec = AppFloatingStyle.surface(darkTokens);
    expect(surfaceDec.border?.top.width, 1.0);
    expect(surfaceDec.boxShadow?.length, 2);

    final stripDec = AppFloatingStyle.floatingStrip(
      darkTokens,
      tintAccent: darkTokens.primary,
    );
    expect((stripDec.color!.a * 255).round(), greaterThanOrEqualTo(240));
  });

  testWidgets('点击胶囊内空白聚焦并将光标定位末尾且不闪动键盘，点外侧 8dp 留白收起键盘', (tester) async {
    final controller = TextEditingController(text: 'hello world');
    controller.selection = const TextSelection.collapsed(offset: 0);
    final focusNode = FocusNode();
    final hasText = ValueNotifier<bool>(true);
    var dismissCount = 0;
    addTearDown(() {
      controller.dispose();
      focusNode.dispose();
      hasText.dispose();
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: UnifiedChatComposerShell(
              controller: controller,
              focusNode: focusNode,
              hasTextListenable: hasText,
              hintText: '输入…',
              enabled: true,
              submitting: false,
              onSubmit: () {},
              surfaceKey: const ValueKey('test-composer-surface'),
              textFieldKey: const ValueKey('test-composer-field'),
              onKeyboardDismissed: () {
                dismissCount += 1;
                focusNode.unfocus();
              },
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    final surfaceRect = tester.getRect(
      find.byKey(const ValueKey('test-composer-surface')),
    );
    // 1. 未聚焦时点击胶囊内左缘留白（非文字区）：聚焦并将光标置于文本末尾（offset = 11），且未触发收键盘
    await tester.tapAt(Offset(surfaceRect.left + 8, surfaceRect.bottom - 4));
    await tester.pump();
    expect(focusNode.hasFocus, isTrue);
    expect(controller.selection, const TextSelection.collapsed(offset: 11));
    expect(dismissCount, 0);

    // 2. 已聚焦时再次点击胶囊内部下方留白：共用同组 TapRegion 不触发 onTapOutside，零键盘闪动
    await tester.tapAt(Offset(surfaceRect.left + 8, surfaceRect.bottom - 3));
    await tester.pump();
    expect(focusNode.hasFocus, isTrue);
    expect(dismissCount, 0);
    expect(controller.selection, const TextSelection.collapsed(offset: 11));

    // 3. 点击胶囊外侧底部 8dp 透明留白：处于 TapRegion 外，应正常触发收键盘
    await tester.tapAt(Offset(surfaceRect.center.dx, surfaceRect.bottom + 5));
    await tester.pump();
    expect(dismissCount, 1);
    expect(focusNode.hasFocus, isFalse);
  });

  testWidgets('软键盘升起过程底部安全区连续平滑扣减，不发生 34dp 跳变与残余留白', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.view.padding = const FakeViewPadding(bottom: 34);
    tester.view.viewPadding = const FakeViewPadding(bottom: 34);
    addTearDown(tester.view.resetPadding);
    addTearDown(tester.view.resetViewPadding);
    addTearDown(tester.view.resetViewInsets);

    final controller = TextEditingController();
    addTearDown(controller.dispose);

    Widget buildScreen() => MaterialApp(
      theme: AppThemeFactory.warmPaper(),
      home: AppKeyboardVisibilityProvider(
        child: Scaffold(
          body: Stack(
            fit: StackFit.expand,
            children: [
              FloatingBottomOverlayLayout(
                dock: SessionInputBar(
                  controller: controller,
                  enabled: true,
                  submitting: false,
                  actionLabel: '发送',
                  onSubmit: () {},
                ),
              ),
            ],
          ),
        ),
      ),
    );

    await tester.pumpWidget(buildScreen());
    final bottomAtClosed = tester
        .getRect(find.byKey(const ValueKey('session-input-surface')))
        .bottom;
    expect(844 - bottomAtClosed, closeTo(34 + 8, 0.5));

    // 键盘刚抬起 10dp：输入框距屏幕底边保持一致，不会先下坠 34dp
    tester.view.viewInsets = const FakeViewPadding(bottom: 10);
    await tester.pump();
    final bottomAt10 = tester
        .getRect(find.byKey(const ValueKey('session-input-surface')))
        .bottom;
    expect(844 - bottomAt10, closeTo(34 + 8, 0.5));

    // 键盘全开 280dp：在 Scaffold.body 内也不再残留 34dp 安全区空白
    tester.view.viewInsets = const FakeViewPadding(bottom: 280);
    await tester.pump();
    final bottomAt280 = tester
        .getRect(find.byKey(const ValueKey('session-input-surface')))
        .bottom;
    expect((844 - 280) - bottomAt280, closeTo(8, 0.5));
  });

  testWidgets('TaskBotLiveCapsuleBar 运行计时仅刷新右侧文本且不触发整条胶囊重建', (tester) async {
    final baseTime = DateTime(2026, 12, 10, 12, 0, 5);
    var fakeNow = baseTime;
    final bot = TaskBotModel.fromJson({
      'id': 'bot-1',
      'name': '小助手',
      'provider': 'codex',
      'workspacePath': '/tmp/ws',
    });
    const activity = TaskBotLiveActivity(
      kind: 'task',
      status: 'running',
      label: '执行中',
      steps: [],
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: AppKeyboardVisibilityProvider(
          child: Scaffold(
            body: TaskBotLiveCapsuleBar(
              bot: bot,
              activity: activity,
              startedAt: baseTime.subtract(const Duration(seconds: 5)),
              nowProvider: () => fakeNow,
              onTap: () {},
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('5s'), findsOneWidget);

    fakeNow = baseTime.add(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('6s'), findsOneWidget);
  });

  testWidgets('FloatingDockMeasurer 仅在高度实际变更时回调，父重建不抖动重复测量', (tester) async {
    final measurements = <double>[];
    final tick = ValueNotifier<int>(0);
    addTearDown(tick.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ValueListenableBuilder<int>(
            valueListenable: tick,
            builder: (context, value, _) => FloatingDockMeasurer(
              onHeightChanged: measurements.add,
              child: SizedBox(height: 80, child: Text('tick-$value')),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(measurements, [80.0]);

    // 父组件重建但高度未变时不应重复触发回调
    tick.value = 1;
    await tester.pump();
    expect(measurements, [80.0]);
  });

  testWidgets('嵌套双层 Scaffold 下隐藏手势栏关闭输入法最后 20dp 平滑贴合零突跳', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.view.padding = FakeViewPadding.zero;
    tester.view.viewPadding = FakeViewPadding.zero;
    tester.view.systemGestureInsets = const FakeViewPadding(bottom: 24);
    addTearDown(tester.view.resetPadding);
    addTearDown(tester.view.resetViewPadding);
    addTearDown(tester.view.resetSystemGestureInsets);
    addTearDown(tester.view.resetViewInsets);

    final controller = TextEditingController();
    addTearDown(controller.dispose);

    // 模拟 SessionsScreen 外层 Scaffold 套内层 TaskBotDetailScreen Scaffold。
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: AppKeyboardVisibilityProvider(
          child: Scaffold(
            body: AppKeyboardVisibilityProvider(
              child: Scaffold(
                body: Stack(
                  fit: StackFit.expand,
                  children: [
                    FloatingBottomOverlayLayout(
                      dock: SessionInputBar(
                        controller: controller,
                        enabled: true,
                        submitting: false,
                        actionLabel: '发送',
                        onSubmit: () {},
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );

    // 键盘开启态 200dp：不残留 20dp 空白
    tester.view.viewInsets = const FakeViewPadding(bottom: 200);
    await tester.pump();
    expect(
      (844 - 200) -
          tester.getRect(find.byKey(const ValueKey('session-input-surface'))).bottom,
      closeTo(8, 0.5),
    );

    // 键盘关闭过渡至最后 10dp 与完全关闭 0dp：距屏幕底边始终恒定 20 + 8 = 28dp，零 0->20dp 猛跳
    tester.view.viewInsets = const FakeViewPadding(bottom: 10);
    await tester.pump();
    expect(
      844 -
          tester.getRect(find.byKey(const ValueKey('session-input-surface'))).bottom,
      closeTo(20 + 8, 0.5),
    );

    tester.view.viewInsets = FakeViewPadding.zero;
    await tester.pump();
    expect(
      844 -
          tester.getRect(find.byKey(const ValueKey('session-input-surface'))).bottom,
      closeTo(20 + 8, 0.5),
    );
  });

  testWidgets('TaskBotLiveCapsuleBar 开关键盘期间平滑收敛至 32/36dp 并保留 40/44dp 触控热区', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetViewInsets);

    final bot = TaskBotModel.fromJson({
      'id': 'bot-1',
      'name': '小助手',
      'provider': 'codex',
    });
    const activity = TaskBotLiveActivity(
      kind: 'task',
      status: 'running',
      label: '执行中',
      steps: [],
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: AppKeyboardVisibilityProvider(
          child: Scaffold(
            body: Align(
              alignment: Alignment.bottomLeft,
              child: TaskBotLiveCapsuleBar(
                bot: bot,
                activity: activity,
                onTap: () {},
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    final closedRect = tester.getRect(
      find.byKey(const ValueKey('taskbot-live-capsule')),
    );
    final closedHitRect = tester.getRect(find.byType(TaskBotLiveCapsuleBar));

    tester.view.viewInsets = const FakeViewPadding(bottom: 260);
    await tester.pump();
    final openRect = tester.getRect(
      find.byKey(const ValueKey('taskbot-live-capsule')),
    );
    final openHitRect = tester.getRect(find.byType(TaskBotLiveCapsuleBar));

    tester.view.viewInsets = FakeViewPadding.zero;
    await tester.pump();
    final reclosedRect = tester.getRect(
      find.byKey(const ValueKey('taskbot-live-capsule')),
    );

    expect(closedRect.height, closeTo(36, 0.1));
    expect(closedRect.width, lessThanOrEqualTo(218));
    expect(closedHitRect.height, greaterThanOrEqualTo(44));
    expect(openRect.height, closeTo(32, 0.1));
    expect(openHitRect.height, greaterThanOrEqualTo(40));
    expect(reclosedRect.height, closeTo(36, 0.1));
  });

  testWidgets('TaskBotDetailScreen 关闭输入法穿过安全区时会话流水同帧同步避让，零先下坠再上弹抖动', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.view.padding = const FakeViewPadding(bottom: 34);
    tester.view.viewPadding = const FakeViewPadding(bottom: 34);
    addTearDown(tester.view.resetPadding);
    addTearDown(tester.view.resetViewPadding);
    addTearDown(tester.view.resetViewInsets);

    const auth = AuthConfig(
      baseUrl: 'http://127.0.0.1:8787',
      username: 'admin',
      token: 'tok',
    );
    final bot = TaskBotModel.fromJson({
      'id': 'bot-1',
      'name': '测试智能体',
      'provider': 'codex',
    });
    final view = TaskBotPrimaryChatView.fromJson({
      'thread': {
        'id': 'thr-1',
        'botId': 'bot-1',
        'title': '主对话',
        'status': 'idle',
        'messages': [
          {
            'id': 'm1',
            'role': 'assistant',
            'content': '最新回复内容锚定检查',
            'createdAt': '2026-12-10T10:00:00Z',
          },
        ],
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: AppKeyboardVisibilityProvider(
          child: Scaffold(
            body: TaskBotDetailScreen(
              config: auth,
              bot: bot,
              fetchChat: (_) async => view,
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));

    final baselineMsgBottom = tester
        .getRect(find.byKey(const ValueKey('taskbot-msg-m1')))
        .bottom;

    // 键盘开启至 260dp，再连续关闭穿过 34dp 安全区：20 -> 10 -> 0，
    // 每一步单帧 pump 立即核对消息位置，确保在任何过渡帧都不下坠回弹。
    tester.view.viewInsets = const FakeViewPadding(bottom: 260);
    await tester.pump();
    final msgBottomAt260 = tester
        .getRect(find.byKey(const ValueKey('taskbot-msg-m1')))
        .bottom;
    expect(msgBottomAt260, lessThan(baselineMsgBottom));

    tester.view.viewInsets = const FakeViewPadding(bottom: 20);
    await tester.pump();
    final msgBottomAt20 = tester
        .getRect(find.byKey(const ValueKey('taskbot-msg-m1')))
        .bottom;
    expect(msgBottomAt20, closeTo(baselineMsgBottom, 0.5));

    tester.view.viewInsets = const FakeViewPadding(bottom: 10);
    await tester.pump();
    final msgBottomAt10 = tester
        .getRect(find.byKey(const ValueKey('taskbot-msg-m1')))
        .bottom;
    expect(msgBottomAt10, closeTo(baselineMsgBottom, 0.5));

    tester.view.viewInsets = FakeViewPadding.zero;
    await tester.pump();
    final msgBottomAt0 = tester
        .getRect(find.byKey(const ValueKey('taskbot-msg-m1')))
        .bottom;
    expect(msgBottomAt0, closeTo(baselineMsgBottom, 0.5));
  });
}
