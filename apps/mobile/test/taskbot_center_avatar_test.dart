import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/state/taskbot_avatar_state_resolver.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/ui/taskbot_center_stage.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/ui/taskbot_companion_avatar.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/ui/taskbot_companion_avatar_rings.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/ui/taskbot_spotlight_overlay.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/ui/taskbot_wavy_petal_clipper.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_avatar.dart';

TaskBotModel _sampleBot({
  String name = '三上',
  String? model = 'gpt-5.4',
  String? workspacePath = '/workspace/rcodex-app',
  String description = '',
}) => TaskBotModel.fromJson({
  'id': 'bot-center-test',
  'name': name,
  'model': model,
  'workspacePath': workspacePath,
  'description': description,
  'avatar': {'mascot': 'orca', 'palette': 'cyan', 'accessory': 'hardhat'},
});

TaskBotPrimaryChatView _chatView({
  String status = 'idle',
  TaskBotPendingApproval? pendingApproval,
  TaskBotLiveActivity? liveActivity,
  bool heartbeatRunning = false,
  int scheduleRunning = 0,
}) => TaskBotPrimaryChatView(
  thread: TaskBotChatThread(
    id: 't1',
    botId: 'bot-center-test',
    title: 'primary',
    status: status,
    pendingApproval: pendingApproval,
  ),
  liveActivity: liveActivity,
  heartbeatState: TaskBotHeartbeatState(running: heartbeatRunning),
  scheduleSummary: TaskBotScheduleSummary(runningCount: scheduleRunning),
);

Widget _wrapWithApp(
  Widget child, {
  ThemeData? theme,
  Size size = const Size(390, 844),
}) => AppScope(
  dependencies: AppDependencies(),
  child: MaterialApp(
    theme: theme ?? AppThemeFactory.warmPaper(),
    home: MediaQuery(
      data: MediaQueryData(size: size, padding: const EdgeInsets.only(top: 44)),
      child: Scaffold(body: child),
    ),
  ),
);

void main() {
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  group('9 态本地推导优先级与防抖', () {
    final now = DateTime(2026, 12, 23, 21, 0, 0);

    test('严格遵循 waiting > patrolling > working > warming > thinking > error > celebrating > resting > idle', () {
      expect(
        resolveTaskBotAvatarStateKey(
          view: _chatView(
            status: 'waiting_approval',
            heartbeatRunning: true,
            liveActivity: const TaskBotLiveActivity(
              kind: 'task',
              status: 'running',
              label: '执行命令',
            ),
          ),
          fallbackHeartbeatState: null,
          fallbackScheduleSummary: null,
          now: now,
        ),
        'waiting',
      );
      expect(
        resolveTaskBotAvatarStateKey(
          view: _chatView(heartbeatRunning: true, scheduleRunning: 1),
          fallbackHeartbeatState: null,
          fallbackScheduleSummary: null,
          now: now,
        ),
        'patrolling',
      );
      expect(
        resolveTaskBotAvatarStateKey(
          view: _chatView(
            status: 'running',
            liveActivity: const TaskBotLiveActivity(
              kind: 'chat',
              status: 'running',
              label: '跑单测',
              steps: [
                TaskBotLiveStep(
                  id: 's1',
                  kind: 'command',
                  title: 'flutter test',
                  status: 'running',
                ),
              ],
            ),
          ),
          fallbackHeartbeatState: null,
          fallbackScheduleSummary: null,
          now: now,
        ),
        'working',
      );
      expect(
        resolveTaskBotAvatarStateKey(
          view: _chatView(status: 'running'),
          fallbackHeartbeatState: null,
          fallbackScheduleSummary: null,
          isBusy: true,
          justSentAt: now.subtract(const Duration(milliseconds: 1200)),
          now: now,
        ),
        'warming',
      );
      expect(
        resolveTaskBotAvatarStateKey(
          view: _chatView(status: 'running'),
          fallbackHeartbeatState: null,
          fallbackScheduleSummary: null,
          isBusy: true,
          justSentAt: now.subtract(const Duration(milliseconds: 3000)),
          now: now,
        ),
        'thinking',
      );
      expect(
        resolveTaskBotAvatarStateKey(
          view: _chatView(status: 'error'),
          fallbackHeartbeatState: null,
          fallbackScheduleSummary: null,
          now: now,
        ),
        'error',
      );
      expect(
        resolveTaskBotAvatarStateKey(
          view: _chatView(status: 'idle'),
          fallbackHeartbeatState: null,
          fallbackScheduleSummary: null,
          lastCompletedAt: now.subtract(const Duration(seconds: 3)),
          now: now,
        ),
        'celebrating',
      );
      expect(
        resolveTaskBotAvatarStateKey(
          view: _chatView(status: 'idle'),
          fallbackHeartbeatState: null,
          fallbackScheduleSummary: null,
          lastInteractionAt: now.subtract(const Duration(minutes: 6)),
          now: now,
        ),
        'resting',
      );
      expect(
        resolveTaskBotAvatarStateKey(
          view: _chatView(status: 'idle'),
          fallbackHeartbeatState: null,
          fallbackScheduleSummary: null,
          lastInteractionAt: now.subtract(const Duration(minutes: 1)),
          now: now,
        ),
        'idle',
      );
    });

    test('紧急态 0ms 切换，普通态遵守 1500ms 防抖且 reset 清锁', () async {
      final debouncer = TaskBotAvatarStateDebouncer(
        minDwell: const Duration(milliseconds: 120),
      );
      addTearDown(debouncer.dispose);

      final t0 = DateTime(2026, 12, 23, 21, 0, 0);
      expect(debouncer.update('thinking', onDelayedChange: (_) {}, now: t0), isTrue);
      expect(debouncer.current, 'thinking');

      // 普通态切 working 在 50ms 内被防抖挂起。
      String? delayed;
      expect(
        debouncer.update(
          'working',
          onDelayedChange: (s) => delayed = s,
          now: t0.add(const Duration(milliseconds: 50)),
        ),
        isFalse,
      );
      expect(debouncer.current, 'thinking');

      // 紧急态 waiting 0ms 立刻抢占。
      expect(
        debouncer.update(
          'waiting',
          onDelayedChange: (_) {},
          now: t0.add(const Duration(milliseconds: 60)),
        ),
        isTrue,
      );
      expect(debouncer.current, 'waiting');
      expect(delayed, isNull);

      // reset 清锁后可立刻切回任意态。
      debouncer.reset();
      expect(debouncer.current, 'idle');
      expect(debouncer.update('resting', onDelayedChange: (_) {}, now: t0), isTrue);
      expect(debouncer.current, 'resting');
    });
  });

  group('TaskBotCenterStageController 四阶状态机与迟滞防抖', () {
    test('56dp 收缩 / 20dp 恢复迟滞区间与键盘/矮视口/空态规则', () async {
      final ctrl = TaskBotCenterStageController();
      addTearDown(ctrl.dispose);

      ctrl.syncContext(isEmptyFeed: false, keyboardOpen: false, viewportHeight: 844);
      expect(ctrl.mode, TaskBotHeaderMode.stage);

      ctrl.handleScrollPixels(55);
      expect(ctrl.mode, TaskBotHeaderMode.stage);

      ctrl.handleScrollPixels(57);
      expect(ctrl.mode, TaskBotHeaderMode.compact);

      // 停留在迟滞区间 21..56dp 不反复切换。
      ctrl.handleScrollPixels(25);
      expect(ctrl.mode, TaskBotHeaderMode.compact);

      ctrl.handleScrollPixels(20);
      expect(ctrl.mode, TaskBotHeaderMode.stage);

      // Spotlight 打开后遇软键盘弹起立即切 compact。
      ctrl.openSpotlight();
      expect(ctrl.mode, TaskBotHeaderMode.spotlight);

      ctrl.syncContext(isEmptyFeed: false, keyboardOpen: true, viewportHeight: 844);
      expect(ctrl.mode, TaskBotHeaderMode.compact);

      // 键盘收起延时 120ms 恢复。
      ctrl.syncContext(isEmptyFeed: false, keyboardOpen: false, viewportHeight: 844);
      expect(ctrl.mode, TaskBotHeaderMode.compact);
      await Future<void>.delayed(const Duration(milliseconds: 150));
      expect(ctrl.mode, TaskBotHeaderMode.stage);

      // 矮视口 <520dp 强制常驻 compact。
      ctrl.syncContext(isEmptyFeed: false, keyboardOpen: false, viewportHeight: 480);
      expect(ctrl.mode, TaskBotHeaderMode.compact);

      // 空对话强制 emptyHero。
      ctrl.syncContext(isEmptyFeed: true, keyboardOpen: false, viewportHeight: 844);
      expect(ctrl.mode, TaskBotHeaderMode.emptyHero);
    });
  });

  group('TaskBotWavyPetalEngine 收敛不对称花瓣物理边界', () {
    test('半径严格钳位在 [0.362, 0.488] 且弹簧拉扯可产生非对称位移', () {
      final engine = TaskBotWavyPetalEngine(random: math.Random(42));
      addTearDown(engine.dispose);
      engine.syncStaticMode(stateKey: 'idle', reduced: false, disabled: false);

      for (var i = 0; i < 96; i++) {
        final theta = (i / 96) * math.pi * 2;
        final r = engine.radiusAt(theta);
        expect(r, inInclusiveRange(0.362, 0.488));
      }

      engine.tugAtAngle(0.0, strength: 1.5);
      engine.step(0.016, stateKey: 'celebrating', vivid: true);
      final rPulled = engine.radiusAt(0.0);
      final rSide = engine.radiusAt(math.pi / 2);
      expect(rPulled, inInclusiveRange(0.362, 0.488));
      expect(rSide, inInclusiveRange(0.362, 0.488));
      expect((rPulled - rSide).abs(), greaterThan(0.001));
    });
  });

  group('居中头像 Widget 交互、极端态与双语验收', () {
    testWidgets('320px 窄屏 + 超长名称在 Stage / Compact 双态与暗色主题零溢出且零重叠', (tester) async {
      final bot = _sampleBot(
        name: '全栈基础设施自动化巡检与多集群运维总控智能体',
      );
      await tester.pumpWidget(
        _wrapWithApp(
          theme: AppThemeFactory.warmCharcoal(),
          size: const Size(320, 680),
          Column(
            children: [
              TaskBotCenterStageSlot(
                key: const ValueKey('slot-stage'),
                bot: bot,
                avatarStateKey: 'working',
                mode: TaskBotHeaderMode.stage,
                onTap: () {},
                onLongPressAvatarPicker: () {},
              ),
              const SizedBox(height: 24),
              TaskBotCenterStageSlot(
                key: const ValueKey('slot-compact'),
                bot: bot,
                avatarStateKey: 'thinking',
                mode: TaskBotHeaderMode.compact,
                onTap: () {},
                onLongPressAvatarPicker: () {},
              ),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
      final stageSlot = find.byKey(const ValueKey('slot-stage'));
      final compactSlot = find.byKey(const ValueKey('slot-compact'));
      final stageAvatarRect = tester.getRect(
        find.descendant(
          of: stageSlot,
          matching: find.byKey(const ValueKey('taskbot-center-avatar-button')),
        ),
      );
      final stagePillRect = tester.getRect(
        find.descendant(
          of: stageSlot,
          matching: find.byKey(const ValueKey('taskbot-stage-name-pill')),
        ),
      );
      // 名称微胶囊顶边必须严格低于花瓣头像底边（≥6dp 安全距离，绝不重叠）。
      expect(stagePillRect.top - stageAvatarRect.bottom, greaterThanOrEqualTo(6.0));

      // Compact 态不再渲染横条，单一 Q 弹花瓣头像微缩保留并隐藏名称条。
      expect(
        find.descendant(
          of: compactSlot,
          matching: find.byKey(const ValueKey('taskbot-center-avatar-button')),
        ),
        findsOneWidget,
      );
      final compactAvatar = tester.widget<TaskBotCompanionAvatar>(
        find.descendant(
          of: compactSlot,
          matching: find.byType(TaskBotCompanionAvatar),
        ),
      );
      expect(compactAvatar.wavyPetal, isTrue);
      // 默认吉祥物主动隐藏右下角 accessory 徽章避免重叠。
      final avatarWidget = tester.widget<TaskBotAvatar>(find.byType(TaskBotAvatar).first);
      expect(avatarWidget.showAccessory, isFalse);
    });

    testWidgets('单击打开 Spotlight，长按 400ms 直达换头像', (tester) async {
      var tapped = 0;
      var longPressed = 0;
      await tester.pumpWidget(
        _wrapWithApp(
          Center(
            child: TaskBotCenterStageSlot(
              bot: _sampleBot(),
              avatarStateKey: 'idle',
              mode: TaskBotHeaderMode.stage,
              onTap: () => tapped++,
              onLongPressAvatarPicker: () => longPressed++,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('taskbot-center-avatar-button')));
      await tester.pumpAndSettle();
      expect(tapped, 1);
      expect(longPressed, 0);

      final gesture = await tester.startGesture(
        tester.getCenter(find.byKey(const ValueKey('taskbot-center-avatar-button'))),
      );
      await tester.pump(const Duration(milliseconds: 420));
      await gesture.up();
      await tester.pumpAndSettle();
      expect(longPressed, 1);
      expect(tapped, 1);
    });

    testWidgets('Spotlight 浮卡满足 44dp 动作钮与英文双语零中文残留', (tester) async {
      AppText.setLocalePreset(AppLocalePreset.en);
      var scrolledTop = false;
      var pickedAvatar = false;
      var openedStates = false;
      var dismissed = false;

      await tester.pumpWidget(
        _wrapWithApp(
          theme: AppThemeFactory.warmCharcoal(),
          TaskBotSpotlightOverlay(
            bot: _sampleBot(
              name: 'OpsBot',
              model: 'claude-4',
              workspacePath: '/srv/rcodex',
            ),
            avatarStateKey: 'waiting',
            stateDetail: '2 pending confirmation',
            canScrollToTop: true,
            onDismiss: () => dismissed = true,
            onScrollToTop: () => scrolledTop = true,
            onOpenAvatarPicker: () => pickedAvatar = true,
            onOpenAvatarStates: () => openedStates = true,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('OpsBot'), findsOneWidget);
      expect(find.text('Needs approval · 2 pending confirmation'), findsOneWidget);
      expect(find.text('claude-4 · rcodex'), findsOneWidget);
      expect(find.text('Top'), findsOneWidget);
      expect(find.text('Avatar'), findsOneWidget);
      expect(find.text('States'), findsOneWidget);

      final topBtnSize = tester.getSize(
        find.byKey(const ValueKey('taskbot-spotlight-scroll-top')),
      );
      expect(topBtnSize.height, greaterThanOrEqualTo(44.0));

      await tester.tap(find.byKey(const ValueKey('taskbot-spotlight-scroll-top')));
      await tester.pumpAndSettle();
      expect(dismissed, isTrue);
      expect(scrolledTop, isTrue);

      await tester.tap(find.byKey(const ValueKey('taskbot-spotlight-change-avatar')));
      await tester.pumpAndSettle();
      expect(pickedAvatar, isTrue);

      await tester.tap(find.byKey(const ValueKey('taskbot-spotlight-avatar-states')));
      await tester.pumpAndSettle();
      expect(openedStates, isTrue);
    });

    testWidgets('EmptyHero 呈现 96dp 主角头像且 top bar center slot 隐去防重复', (tester) async {
      await tester.pumpWidget(
        _wrapWithApp(
          Column(
            children: [
              TaskBotCenterStageSlot(
                bot: _sampleBot(description: '代码与运维助手'),
                avatarStateKey: 'idle',
                mode: TaskBotHeaderMode.emptyHero,
                onTap: () {},
                onLongPressAvatarPicker: () {},
              ),
              TaskBotEmptyHero(
                bot: _sampleBot(description: '代码与运维助手'),
                avatarStateKey: 'idle',
              ),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('taskbot-center-avatar-button')), findsNothing);
      expect(find.byKey(const ValueKey('taskbot-empty-intro')), findsOneWidget);
      final avatar = tester.widget<TaskBotAvatar>(find.byType(TaskBotAvatar));
      expect(avatar.size, 96);
      expect(avatar.showAccessory, isFalse);
    });

    testWidgets('compact 模式下名称条隐藏不拦截下方消息区点击且 spotlight 下停用 Ticker', (tester) async {
      var messageTapped = 0;
      var avatarTapped = 0;
      await tester.pumpWidget(
        _wrapWithApp(
          Stack(
            fit: StackFit.expand,
            children: [
              Positioned(
                top: 68,
                left: 0,
                right: 0,
                height: 60,
                child: GestureDetector(
                  key: const ValueKey('underlying-message-hit'),
                  behavior: HitTestBehavior.opaque,
                  onTap: () => messageTapped++,
                  child: const SizedBox.expand(),
                ),
              ),
              Positioned(
                top: 4,
                left: 0,
                right: 0,
                child: Align(
                  alignment: Alignment.topCenter,
                  child: TaskBotCenterStageSlot(
                    bot: _sampleBot(),
                    avatarStateKey: 'working',
                    mode: TaskBotHeaderMode.compact,
                    onTap: () => avatarTapped++,
                    onLongPressAvatarPicker: () {},
                  ),
                ),
              ),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 点击位于 compact 缩放头像（~50dp）正下方、已淡出名称条的区域（y=92）。
      await tester.tapAt(const Offset(195, 92));
      await tester.pumpAndSettle();
      expect(messageTapped, 1);
      expect(avatarTapped, 0);

      // 单一花瓣头像在 compact 下仍保持活跃微缩态。
      final compactAvatar = tester.widget<TaskBotCompanionAvatar>(
        find.byType(TaskBotCompanionAvatar),
      );
      expect(compactAvatar.active, isTrue);
      expect(compactAvatar.wavyPetal, isTrue);

      // 切到 spotlight 时顶栏头像停用 Ticker。
      await tester.pumpWidget(
        _wrapWithApp(
          TaskBotCenterStageSlot(
            bot: _sampleBot(),
            avatarStateKey: 'working',
            mode: TaskBotHeaderMode.spotlight,
            onTap: () {},
            onLongPressAvatarPicker: () {},
          ),
        ),
      );
      await tester.pumpAndSettle();
      final hiddenAvatar = tester.widget<TaskBotCompanionAvatar>(
        find.byType(TaskBotCompanionAvatar),
      );
      expect(hiddenAvatar.active, isFalse);
    });

    testWidgets('长按等待期间切换 mode 立即取消定时器不误弹换头像', (tester) async {
      var tapped = 0;
      var longPressed = 0;
      await tester.pumpWidget(
        _wrapWithApp(
          Center(
            child: TaskBotCenterStageSlot(
              bot: _sampleBot(),
              avatarStateKey: 'idle',
              mode: TaskBotHeaderMode.stage,
              onTap: () => tapped++,
              onLongPressAvatarPicker: () => longPressed++,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final gesture = await tester.startGesture(
        tester.getCenter(find.byKey(const ValueKey('taskbot-center-avatar-button'))),
      );
      await tester.pump(const Duration(milliseconds: 180));

      // 长按尚未满 400ms 时模拟清空对话切到 emptyHero。
      await tester.pumpWidget(
        _wrapWithApp(
          Center(
            child: TaskBotCenterStageSlot(
              bot: _sampleBot(),
              avatarStateKey: 'idle',
              mode: TaskBotHeaderMode.emptyHero,
              onTap: () => tapped++,
              onLongPressAvatarPicker: () => longPressed++,
            ),
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 450));
      await gesture.up();
      await tester.pumpAndSettle();

      expect(longPressed, 0);
      expect(tapped, 0);
    });

    testWidgets('Stage ↔ Compact ↔ Stage 切换保持同一 TaskBotCompanionAvatar State 实例不重建', (tester) async {
      Widget buildSlot(TaskBotHeaderMode mode) => _wrapWithApp(
        Center(
          child: TaskBotCenterStageSlot(
            bot: _sampleBot(),
            avatarStateKey: 'working',
            mode: mode,
            onTap: () {},
            onLongPressAvatarPicker: () {},
          ),
        ),
      );

      await tester.pumpWidget(buildSlot(TaskBotHeaderMode.stage));
      await tester.pumpAndSettle();
      final stageState = tester.state(find.byType(TaskBotCompanionAvatar));

      await tester.pumpWidget(buildSlot(TaskBotHeaderMode.compact));
      await tester.pumpAndSettle();
      final compactState = tester.state(find.byType(TaskBotCompanionAvatar));
      expect(identical(stageState, compactState), isTrue);

      await tester.pumpWidget(buildSlot(TaskBotHeaderMode.stage));
      await tester.pumpAndSettle();
      final backState = tester.state(find.byType(TaskBotCompanionAvatar));
      expect(identical(stageState, backState), isTrue);
    });

    test('键盘收起防抖窗口内变为空对话立即进入 emptyHero', () {
      final ctrl = TaskBotCenterStageController();
      addTearDown(ctrl.dispose);
      ctrl.syncContext(isEmptyFeed: false, keyboardOpen: true, viewportHeight: 844);
      expect(ctrl.mode, TaskBotHeaderMode.compact);

      ctrl.syncContext(isEmptyFeed: true, keyboardOpen: false, viewportHeight: 844);
      expect(ctrl.mode, TaskBotHeaderMode.emptyHero);
    });

    test('WavyPetalEngine 静态归零后跳过冗余 notifyListeners', () {
      final engine = TaskBotWavyPetalEngine(random: math.Random(7));
      addTearDown(engine.dispose);
      engine.syncStaticMode(stateKey: 'idle', reduced: true, disabled: false);

      var notified = 0;
      engine.addListener(() => notified++);
      engine.step(0.016, stateKey: 'idle', vivid: false);
      expect(notified, 0);
    });

    test('working / warming 态驱动 Q 弹花瓣轮廓自身平滑旋转且不渲染外圈旋转弧', () {
      final engine = TaskBotWavyPetalEngine(random: math.Random(7));
      addTearDown(engine.dispose);
      engine.syncStaticMode(stateKey: 'working', reduced: false, disabled: false);
      final before = engine.rotationRad;
      for (var i = 0; i < 10; i++) {
        engine.step(0.016, stateKey: 'working', vivid: true);
      }
      expect(engine.rotationRad, greaterThan(before));

      final warmEngine = TaskBotWavyPetalEngine(random: math.Random(7));
      addTearDown(warmEngine.dispose);
      warmEngine.syncStaticMode(stateKey: 'warming', reduced: false, disabled: false);
      for (var i = 0; i < 10; i++) {
        warmEngine.step(0.016, stateKey: 'warming', vivid: true);
      }
      expect(warmEngine.rotationRad, greaterThan(0));
    });

    testWidgets('Stage 花瓣头像在 working 态不叠加 TaskBotSpinningArcRing 外圈圆环', (tester) async {
      await tester.pumpWidget(
        _wrapWithApp(
          Center(
            child: TaskBotCompanionAvatar(
              avatar: _sampleBot().avatar,
              stateKey: 'working',
              size: 64,
              wavyPetal: true,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byType(TaskBotSpinningArcRing), findsNothing);
    });
  });
}
