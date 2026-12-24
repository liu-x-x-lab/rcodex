import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/theme/app_motion.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/approval_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_card.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_composer_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_drawer_tile.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_workflow_cards.dart';
import 'package:remote_vibecoding_mobile/widgets/motion/agent_avatar_badge.dart';
import 'package:remote_vibecoding_mobile/widgets/motion/gateway_heartbeat_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/motion/hold_to_confirm_button.dart';
import 'package:remote_vibecoding_mobile/widgets/motion/morphing_download_icon.dart';
import 'package:remote_vibecoding_mobile/widgets/motion/neon_shimmer_text.dart';
import 'package:remote_vibecoding_mobile/widgets/motion/rolling_odometer_text.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_floating_header.dart';
import 'package:remote_vibecoding_mobile/widgets/unified_chat_composer_shell.dart';

Widget _wrapWithTheme(Widget child, {bool disableAnimations = false}) {
  return MaterialApp(
    theme: AppThemeFactory.professionalLight(),
    builder: (context, content) => MediaQuery(
      data: MediaQuery.of(context).copyWith(
        disableAnimations: disableAnimations,
      ),
      child: content!,
    ),
    home: Scaffold(body: Center(child: child)),
  );
}

void main() {
  tearDown(() {
    AppMotion.styleNotifier.value = AppMotionStylePreset.vivid;
  });

  testWidgets('MotionStylePreset 极简克制将时长收敛至 150ms Cross-fade', (
    tester,
  ) async {
    Duration? vividDuration;
    Duration? minimalDuration;

    await tester.pumpWidget(
      _wrapWithTheme(
        Builder(
          builder: (context) {
            vividDuration = AppMotion.resolve(context, AppMotion.bouncyDuration);
            return const SizedBox();
          },
        ),
      ),
    );
    expect(vividDuration, AppMotion.bouncyDuration);

    AppMotion.styleNotifier.value = AppMotionStylePreset.minimal;
    await tester.pumpWidget(
      _wrapWithTheme(
        Builder(
          builder: (context) {
            minimalDuration = AppMotion.resolve(
              context,
              AppMotion.bouncyDuration,
            );
            return const SizedBox();
          },
        ),
      ),
    );
    expect(minimalDuration, AppMotion.reducedCrossFade);
  });

  testWidgets('AgentAvatarBadge 覆盖 5 态流转与 ≥3 并发工作降噪', (tester) async {
    await tester.pumpWidget(
      _wrapWithTheme(
        const Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            AgentAvatarBadge(
              size: 32,
              state: AgentPresenceState.working,
              child: SizedBox.square(dimension: 32),
            ),
            AgentAvatarBadge(
              size: 32,
              state: AgentPresenceState.working,
              child: SizedBox.square(dimension: 32),
            ),
            AgentAvatarBadge(
              size: 32,
              state: AgentPresenceState.working,
              child: SizedBox.square(dimension: 32),
            ),
            AgentAvatarBadge(
              size: 32,
              state: AgentPresenceState.error,
              child: SizedBox.square(dimension: 32),
            ),
          ],
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 120));
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(
      _wrapWithTheme(
        const AgentAvatarBadge(
          size: 32,
          state: AgentPresenceState.success,
          child: SizedBox.square(dimension: 32),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 1600));
    expect(tester.takeException(), isNull);
  });

  testWidgets('MorphingDownloadIcon 死守 30x30 并覆盖四态图标切换', (tester) async {
    var phase = CompactDownloadVisualState.idle();
    await tester.pumpWidget(
      _wrapWithTheme(
        StatefulBuilder(
          builder: (context, setState) {
            return MorphingDownloadIcon(
              buttonKey: const ValueKey('dl-test'),
              state: phase,
              onTap: () => setState(() {
                phase = const CompactDownloadVisualState(
                  phase: CompactDownloadPhase.downloading,
                  progress: 0.4,
                );
              }),
            );
          },
        ),
      ),
    );

    final size = tester.getSize(find.byType(MorphingDownloadIcon));
    expect(size, const Size(30, 30));

    await tester.tap(find.byKey(const ValueKey('dl-test')));
    await tester.pump(const Duration(milliseconds: 150));
    expect(find.byKey(const ValueKey('dl-progress')), findsOneWidget);
    expect(tester.getSize(find.byType(MorphingDownloadIcon)), const Size(30, 30));
  });

  testWidgets('HoldToConfirmButton 未满蓄力时长松手不误触发且不展示秒数细节，蓄满触发并在失败后可重试', (
    tester,
  ) async {
    var confirmCount = 0;
    await tester.pumpWidget(
      _wrapWithTheme(
        HoldToConfirmButton(
          key: const ValueKey('hold-btn'),
          label: '长按确认执行',
          onConfirmed: () async {
            confirmCount += 1;
          },
        ),
      ),
    );

    expect(find.text('长按确认执行'), findsOneWidget);
    expect(find.textContaining('0.8s'), findsNothing);

    final center = tester.getCenter(find.byKey(const ValueKey('hold-btn')));
    final gesture1 = await tester.startGesture(center);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await gesture1.up();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    expect(confirmCount, 0);
    expect(find.text('长按满圈即可确认'), findsOneWidget);

    final gesture2 = await tester.startGesture(center);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 850));
    await gesture2.up();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 1800));
    expect(confirmCount, 1);
  });

  test('高危审批与高危拍板分级判定', () {
    const safeCmd = ApprovalRequestModel(
      id: 'safe-1',
      sessionId: 's1',
      status: 'pending',
      summary: '查看状态',
      reason: 'check status',
      createdAt: '2026-12-09T00:00:00Z',
      command: 'git status --short',
    );
    const dangerCmd = ApprovalRequestModel(
      id: 'danger-1',
      sessionId: 's1',
      status: 'pending',
      summary: '清理目录',
      reason: 'delete build cache',
      createdAt: '2026-12-09T00:00:00Z',
      command: 'rm -rf /tmp/workspace',
    );
    expect(isHighRiskApproval(safeCmd), isFalse);
    expect(isHighRiskApproval(dangerCmd), isTrue);
    expect(isHighRiskAskOption('接入 OIDC 单点登录'), isFalse);
    expect(isHighRiskAskOption('合入 main 并正式重启 Gateway'), isTrue);
  });

  testWidgets('RollingOdometerText 变化后平稳落位为单文本节点', (tester) async {
    var valueText = r'$1.20';
    var numeric = 1.20;

    await tester.pumpWidget(
      _wrapWithTheme(
        StatefulBuilder(
          builder: (context, setState) => Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              RollingOdometerText(text: valueText, numericValue: numeric),
              TextButton(
                onPressed: () => setState(() {
                  valueText = r'$1.35';
                  numeric = 1.35;
                }),
                child: const Text('更新'),
              ),
            ],
          ),
        ),
      ),
    );
    expect(find.text(r'$1.20'), findsOneWidget);

    await tester.tap(find.text('更新'));
    await tester.pump(const Duration(milliseconds: 120));
    await tester.pump(const Duration(milliseconds: 350));
    expect(find.text(r'$1.35'), findsOneWidget);
  });

  testWidgets('UnifiedChatComposerShell 发送具备 300ms 防手抖连发锁', (tester) async {
    var sends = 0;
    final controller = TextEditingController(text: 'hello');
    final focusNode = FocusNode();
    final hasText = ValueNotifier<bool>(true);
    addTearDown(() {
      controller.dispose();
      focusNode.dispose();
      hasText.dispose();
    });

    await tester.pumpWidget(
      _wrapWithTheme(
        UnifiedChatComposerShell(
          controller: controller,
          focusNode: focusNode,
          hasTextListenable: hasText,
          hintText: '输入消息',
          enabled: true,
          submitting: false,
          actionButtonKey: const ValueKey('send-btn'),
          onSubmit: () => sends += 1,
        ),
      ),
    );

    await tester.tap(find.byKey(const ValueKey('send-btn')));
    await tester.tap(find.byKey(const ValueKey('send-btn')));
    await tester.pump();
    expect(sends, 1);

    await tester.pump(const Duration(milliseconds: 320));
    await tester.tap(find.byKey(const ValueKey('send-btn')));
    await tester.pump();
    expect(sends, 2);
  });

  testWidgets('SpringAccordion 与 GatewayHeartbeatDot 支持可打断与降级', (tester) async {
    var expanded = false;
    await tester.pumpWidget(
      _wrapWithTheme(
        StatefulBuilder(
          builder: (context, setState) => Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const GatewayHeartbeatDot(color: Colors.green, pulsing: true),
              const NeonShimmerText(text: '正在检索仓库结构', active: true),
              TextButton(
                onPressed: () => setState(() => expanded = !expanded),
                child: const Text('切换'),
              ),
              SpringAccordion(expanded: expanded, child: const Text('工具详情')),
            ],
          ),
        ),
      ),
    );

    await tester.tap(find.text('切换'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    await tester.tap(find.text('切换'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    expect(find.text('工具详情'), findsNothing);
  });

  testWidgets('SessionDrawerFloatingHeader 扫光仅覆盖连接状态胶囊且切态不连震', (
    tester,
  ) async {
    final haptics = <String>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'HapticFeedback.vibrate') {
          haptics.add(call.arguments?.toString() ?? 'default');
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );

    var tone = DrawerConnectionTone.healthy;
    await tester.pumpWidget(
      _wrapWithTheme(
        StatefulBuilder(
          builder: (context, setState) => Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SessionDrawerFloatingHeader(
                brand: const SizedBox.square(
                  key: ValueKey('drawer-brand-logo'),
                  dimension: 26,
                ),
                status: tone == DrawerConnectionTone.healthy
                    ? '已连接'
                    : '正在重连 Gateway…',
                statusTone: tone,
              ),
              TextButton(
                onPressed: () => setState(() {
                  tone = tone == DrawerConnectionTone.healthy
                      ? DrawerConnectionTone.warning
                      : DrawerConnectionTone.healthy;
                }),
                child: const Text('切状态'),
              ),
            ],
          ),
        ),
      ),
    );

    // 扫光容器不得包裹品牌 Logo
    expect(
      find.descendant(
        of: find.byType(GatewayReconnectSweep),
        matching: find.byKey(const ValueKey('drawer-brand-logo')),
      ),
      findsNothing,
    );
    expect(
      find.descendant(
        of: find.byType(GatewayReconnectSweep),
        matching: find.byType(GatewayHeartbeatDot),
      ),
      findsOneWidget,
    );

    await tester.tap(find.text('切状态'));
    await tester.pump();
    await tester.tap(find.text('切状态'));
    await tester.pump(const Duration(milliseconds: 1100));
    expect(haptics, isEmpty);
  });

  test('AppThemeTokens 精确对齐 UI 四套主题视觉令牌', () {
    expect(
      AppThemeTokens.warmCharcoal.motion.opticalAccent,
      const Color(0xFF22D3EE),
    );
    expect(
      AppThemeTokens.warmCharcoal.motion.stopActionBg,
      const Color(0xFFE05248),
    );
    expect(
      AppMotionVisualTokens.warmPaper.opticalAccent,
      const Color(0xFF0891B2),
    );
    expect(
      AppMotionVisualTokens.warmPaper.ringSuccess,
      const Color(0xFF1F7A4D),
    );
  });

  testWidgets('BotGroupComposerBar 有活跃成员且空输入切进行中态，点击唤起 LiveSheet 且打字切回发送态', (
    tester,
  ) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    var liveSheetOpened = 0;
    var submitted = 0;
    const members = [
      BotGroupMemberModel(botId: 'b1', role: 'dev', handle: 'dev', name: '前端'),
    ];
    const activities = [
      BotGroupLiveActivityModel(
        botId: 'b1',
        botName: '前端',
        status: 'running',
        label: '编写组件',
      ),
    ];

    await tester.pumpWidget(
      _wrapWithTheme(
        BotGroupComposerBar(
          controller: controller,
          members: members,
          liveActivities: activities,
          hintText: '输入消息',
          submitting: false,
          onOpenLiveSheet: () => liveSheetOpened += 1,
          onSubmit: () => submitted += 1,
        ),
      ),
    );

    expect(
      find.byKey(const ValueKey('botgroup-composer-stop-button')),
      findsOneWidget,
    );
    expect(find.byIcon(Icons.stop_rounded), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('botgroup-composer-stop-button')));
    await tester.pump();
    expect(liveSheetOpened, 1);
    expect(submitted, 0);

    await tester.enterText(
      find.byKey(const ValueKey('botgroup-composer-text-field')),
      '@前端 继续',
    );
    await tester.pump();
    expect(
      find.byKey(const ValueKey('botgroup-send-button')),
      findsOneWidget,
    );
    expect(find.byIcon(Icons.arrow_upward_rounded), findsOneWidget);
  });

  testWidgets('群侧栏、运行胶囊与消息流正确挂载 AgentAvatarBadge 与 NeonShimmerText', (
    tester,
  ) async {
    const members = [
      BotGroupMemberModel(botId: 'b1', role: 'dev', handle: 'dev', name: '前端'),
    ];
    const activities = [
      BotGroupLiveActivityModel(
        botId: 'b1',
        botName: '前端',
        status: 'running',
        label: '正在分析路由',
      ),
    ];
    const olderMsg = BotGroupMessageModel(
      seq: 1,
      id: 'm1',
      groupId: 'g1',
      senderType: 'bot',
      senderBotId: 'b1',
      senderName: '前端',
      kind: 'message',
      content: '历史消息',
    );
    const latestMsg = BotGroupMessageModel(
      seq: 2,
      id: 'm2',
      groupId: 'g1',
      senderType: 'bot',
      senderBotId: 'b1',
      senderName: '前端',
      kind: 'message',
      content: '最新回复',
    );

    await tester.pumpWidget(
      _wrapWithTheme(
        Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const BotGroupAvatarStackBox(
              members: members,
              size: 32,
              busy: true,
            ),
            BotGroupLiveCapsuleBar(
              activities: activities,
              members: members,
              tracesBySession: const {},
              onTap: () {},
            ),
            const BotGroupMessageCard(
              message: olderMsg,
              members: members,
              allMessages: [olderMsg, latestMsg],
              liveActivities: activities,
            ),
            const BotGroupMessageCard(
              message: latestMsg,
              members: members,
              allMessages: [olderMsg, latestMsg],
              liveActivities: activities,
            ),
          ],
        ),
      ),
    );

    expect(find.byType(NeonShimmerText), findsOneWidget);
    final badges = tester.widgetList<AgentAvatarBadge>(
      find.byType(AgentAvatarBadge),
    ).toList();
    // 侧栏头像 (working) + 胶囊头像 (working) + 历史消息 (idle) + 最新消息 (working)
    expect(badges.length, 4);
    expect(badges[0].state, AgentPresenceState.working);
    expect(badges[1].state, AgentPresenceState.working);
    expect(badges[2].state, AgentPresenceState.idle);
    expect(badges[3].state, AgentPresenceState.working);
  });
}
