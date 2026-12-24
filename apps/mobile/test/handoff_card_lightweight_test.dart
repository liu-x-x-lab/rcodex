import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/services/chat_background_settings_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_mention_widgets.dart';

void main() {
  tearDown(() {
    ServiceRegistry.chatBackgroundSettings.resetForTesting();
  });

  const members = [
    BotGroupMemberModel(
      botId: 'dev-1',
      handle: 'fe',
      name: '前端研发',
      role: 'dev',
      model: 'claude-4',
      available: true,
      avatar: TaskBotAvatarConfig(mascot: 'orca', palette: 'ocean'),
    ),
    BotGroupMemberModel(
      botId: 'dev-2',
      handle: 'be',
      name: '后端研发',
      role: 'dev',
      model: 'gpt-5.4',
      available: true,
      avatar: TaskBotAvatarConfig(mascot: 'fox', palette: 'amber'),
    ),
  ];

  final handoffs = [
    BotGroupHandoffItem.fromJson({
      'botId': 'dev-1',
      'name': '前端研发',
      'task': '按照三档轻透减重方案改造流水指派卡片',
    }),
  ];

  Widget wrapCard({
    required bool dark,
    required List<BotGroupMessageModel> messages,
    required List<BotGroupLiveActivityModel> liveActivities,
    ValueChanged<int>? onJumpToReply,
  }) {
    return MaterialApp(
      themeAnimationDuration: Duration.zero,
      theme: dark ? AppThemeFactory.warmCharcoal() : AppThemeFactory.warmPaper(),
      home: Scaffold(
        body: Padding(
          padding: const EdgeInsets.all(16),
          child: BotGroupDelegationCards(
            senderName: 'PM',
            dispatchSeq: 10,
            handoffs: handoffs,
            members: members,
            messages: messages,
            liveActivities: liveActivities,
            onJumpToReply: onJumpToReply,
          ),
        ),
      ),
    );
  }

  testWidgets('档位 1：已完成收起态彻底去卡片化为 30dp 透明轻行，手动点击展开为轻透单容器', (
    tester,
  ) async {
    ServiceRegistry.chatBackgroundSettings.resetForTesting(
      dark: const ChatBackgroundConfig(
        kind: ChatBackgroundKind.dynamicGlow,
        presetId: 'dynamic_aurora_silk',
      ),
    );

    final completedMessages = [
      BotGroupMessageModel.fromJson({
        'seq': 11,
        'senderType': 'bot',
        'senderBotId': 'dev-1',
        'senderName': '前端研发',
        'kind': 'chat',
        'content': '已完成改造',
        'meta': {
          'sourceMessageSeqs': [10],
        },
      }),
    ];
    int? jumpedSeq;

    await tester.pumpWidget(
      wrapCard(
        dark: true,
        messages: completedMessages,
        liveActivities: const [],
        onJumpToReply: (seq) => jumpedSeq = seq,
      ),
    );
    await tester.pumpAndSettle();

    final surfaceFinder = find.byKey(const ValueKey('botgroup-delegation-surface-10'));
    final surfaceBox = tester.widget<DecoratedBox>(surfaceFinder);
    final dec = surfaceBox.decoration as BoxDecoration;
    expect(dec.color, Colors.transparent);
    expect(dec.border, isNull);
    expect(tester.getSize(surfaceFinder).height, closeTo(30, 0.5));
    expect(find.byType(BackdropFilter), findsNothing);

    // 点击「已完成」直达对应回复
    await tester.tap(find.byKey(const ValueKey('botgroup-delegation-jump-10')));
    expect(jumpedSeq, 11);

    // 点击展开 -> 切换为单一轻透容器并展示任务详情
    await tester.tap(find.byKey(const ValueKey('botgroup-delegation-toggle-10')));
    await tester.pumpAndSettle();
    final expandedDec =
        tester.widget<DecoratedBox>(surfaceFinder).decoration as BoxDecoration;
    expect(expandedDec.color, isNot(Colors.transparent));
    expect(expandedDec.border, isNotNull);
    expect(find.text('按照三档轻透减重方案改造流水指派卡片'), findsOneWidget);
  });

  testWidgets('档位 2：进行中头体合一单容器、展开隐藏冗余进行中、四象限透明色与 opticalAccent 指示', (
    tester,
  ) async {
    final runningLive = [
      BotGroupLiveActivityModel.fromJson({
        'botId': 'dev-1',
        'botName': '前端研发',
        'status': 'running',
        'label': '正在校验对比度',
        'steps': [
          {'title': 'flutter test botgroup_timeline_parity_test.dart', 'status': 'running'},
        ],
        'sourceMessageSeqs': [10],
      }),
    ];

    final darkTokens =
        AppThemeFactory.warmCharcoal().extension<AppThemeTokens>()!;
    final lightTokens =
        AppThemeFactory.warmPaper().extension<AppThemeTokens>()!;

    // 1) 暗色 × 有壁纸：pageBackground @ 0.34，展开态隐藏顶部冗余「进行中」
    ServiceRegistry.chatBackgroundSettings.resetForTesting(
      dark: const ChatBackgroundConfig(
        kind: ChatBackgroundKind.dynamicGlow,
        presetId: 'dynamic_aurora_silk',
      ),
    );
    await tester.pumpWidget(
      wrapCard(dark: true, messages: const [], liveActivities: runningLive),
    );
    await tester.pump();

    final surfaceFinder = find.byKey(const ValueKey('botgroup-delegation-surface-10'));
    var dec =
        tester.widget<DecoratedBox>(surfaceFinder).decoration as BoxDecoration;
    expect(dec.color, darkTokens.pageBackground.withValues(alpha: 0.34));
    expect(dec.borderRadius, BorderRadius.circular(14));
    expect(find.text('进行中'), findsNothing);
    expect(find.text('工作中'), findsOneWidget);
    expect(find.byType(BackdropFilter), findsNothing);

    final spinner = tester.widget<CircularProgressIndicator>(
      find.byType(CircularProgressIndicator),
    );
    expect(spinner.color, darkTokens.motion.opticalAccent);

    // 手动折叠后头部显示「进行中」
    await tester.tap(find.byKey(const ValueKey('botgroup-delegation-toggle-10')));
    await tester.pumpAndSettle();
    expect(find.text('进行中'), findsOneWidget);
    expect(find.text('工作中'), findsNothing);

    // 2) 暗色 × 纯色画布：white @ 0.048
    ServiceRegistry.chatBackgroundSettings.resetForTesting();
    await tester.pump();
    dec = tester.widget<DecoratedBox>(surfaceFinder).decoration as BoxDecoration;
    expect(dec.color, Colors.white.withValues(alpha: 0.048));

    // 3) 浅色 × 有壁纸：white @ 0.56
    ServiceRegistry.chatBackgroundSettings.resetForTesting(
      light: const ChatBackgroundConfig(
        kind: ChatBackgroundKind.dynamicGlow,
        presetId: 'luminous_aurora',
      ),
    );
    await tester.pumpWidget(
      wrapCard(dark: false, messages: const [], liveActivities: runningLive),
    );
    await tester.pump();
    dec = tester.widget<DecoratedBox>(surfaceFinder).decoration as BoxDecoration;
    expect(dec.color, Colors.white.withValues(alpha: 0.56));

    // 4) 浅色 × 纯色画布：textPrimary @ 0.036
    ServiceRegistry.chatBackgroundSettings.resetForTesting();
    await tester.pump();
    dec = tester.widget<DecoratedBox>(surfaceFinder).decoration as BoxDecoration;
    expect(dec.color, lightTokens.textPrimary.withValues(alpha: 0.036));
  });

  testWidgets('档位 3：待审批强琥珀单容器强制展开且不折叠', (tester) async {
    ServiceRegistry.chatBackgroundSettings.resetForTesting(
      dark: const ChatBackgroundConfig(
        kind: ChatBackgroundKind.dynamicGlow,
        presetId: 'dynamic_aurora_silk',
      ),
    );
    final waitingLive = [
      BotGroupLiveActivityModel.fromJson({
        'botId': 'dev-1',
        'botName': '前端研发',
        'status': 'waiting_approval',
        'label': '等待审批执行命令',
        'sourceMessageSeqs': [10],
      }),
    ];

    final darkTokens =
        AppThemeFactory.warmCharcoal().extension<AppThemeTokens>()!;
    await tester.pumpWidget(
      wrapCard(dark: true, messages: const [], liveActivities: waitingLive),
    );
    await tester.pump();

    final surfaceFinder = find.byKey(const ValueKey('botgroup-delegation-surface-10'));
    final dec =
        tester.widget<DecoratedBox>(surfaceFinder).decoration as BoxDecoration;
    expect(
      dec.color,
      Color.alphaBlend(
        darkTokens.warning.withValues(alpha: 0.16),
        darkTokens.surface,
      ).withValues(alpha: 0.76),
    );
    expect(find.text('待审批'), findsNWidgets(2));
    expect(find.byIcon(Icons.expand_less_rounded), findsNothing);
    expect(find.byIcon(Icons.expand_more_rounded), findsNothing);
  });
}
