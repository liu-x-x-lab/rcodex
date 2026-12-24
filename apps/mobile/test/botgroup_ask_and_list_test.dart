import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_card.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_drawer_tile.dart';

void main() {
  testWidgets('拍板卡选项条目采用轻透质感与主题主色单选态，无实心底砖与右箭头', (tester) async {
    final theme = AppThemeFactory.developerDark();
    final tokens = theme.extension<AppThemeTokens>()!;

    await tester.pumpWidget(
      MaterialApp(
        theme: theme,
        home: Scaffold(
          body: BotGroupAskUserCard(
            question: '请选择上线策略：',
            options: const ['方案 A：直接上线', '方案 B：先灰度 10%'],
            senderName: 'PM',
            resolved: false,
            onConfirmReply: (_) async => true,
            onPrefillReply: (_) {},
          ),
        ),
      ),
    );

    final optInk = find.byKey(const ValueKey('botgroup-ask-option-1'));
    expect(optInk, findsOneWidget);
    // 取消右箭头与实心 surfaceSoft 底砖
    expect(
      find.descendant(
        of: optInk,
        matching: find.byIcon(Icons.chevron_right_rounded),
      ),
      findsNothing,
    );
    final optAnimated = find
        .descendant(of: optInk, matching: find.byType(AnimatedContainer))
        .first;
    final idleBox =
        tester.widget<AnimatedContainer>(optAnimated).decoration!
            as BoxDecoration;
    expect(idleBox.color, isNot(tokens.surfaceSoft));
    expect((idleBox.color?.a ?? 1.0), lessThan(0.2));

    // 点击选中后使用主题主色边框（非硬编码 warning）并展开发送操作条
    await tester.tap(optInk);
    await tester.pumpAndSettle();
    final selectedBox =
        tester.widget<AnimatedContainer>(optAnimated).decoration!
            as BoxDecoration;
    final borderColor = selectedBox.border?.top.color;
    expect(borderColor, isNotNull);
    expect(
      borderColor!.toARGB32(),
      tokens.primary.withValues(alpha: 0.52).toARGB32(),
    );
    expect(
      find.byKey(const ValueKey('botgroup-ask-inline-actions')),
      findsOneWidget,
    );
  });

  testWidgets('拍板卡与总览 Sheet 恢复自定义输入选项，支持空值禁用、失败保留与提交成功收敛', (
    tester,
  ) async {
    final replies = <String>[];
    var shouldSucceed = false;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: SingleChildScrollView(
            child: BotGroupAskUserCard(
              question: '请拍板发布窗口：',
              options: const ['今晚 22:00', '明早 09:00'],
              senderName: 'Ops',
              resolved: false,
              onConfirmReply: (text) async {
                replies.add(text);
                return shouldSucceed;
              },
              onPrefillReply: (_) {},
            ),
          ),
        ),
      ),
    );

    // 1. 卡片内打开「自定义输入」，空输入禁用发送按钮
    await tester.tap(
      find.byKey(const ValueKey('botgroup-ask-custom-option-btn')),
    );
    await tester.pumpAndSettle();

    final sendBtnFinder = find.byKey(
      const ValueKey('botgroup-ask-custom-send-btn'),
    );
    expect(tester.widget<FilledButton>(sendBtnFinder).onPressed, isNull);

    // 2. 输入空白不启用；输入实际自定义方案启用发送；失败时保留输入不清空
    await tester.enterText(
      find.byKey(const ValueKey('botgroup-ask-custom-input')),
      '   ',
    );
    await tester.pump();
    expect(tester.widget<FilledButton>(sendBtnFinder).onPressed, isNull);

    await tester.enterText(
      find.byKey(const ValueKey('botgroup-ask-custom-input')),
      '先灰度 5% 观察 15 分钟再扩量',
    );
    await tester.pump();
    expect(tester.widget<FilledButton>(sendBtnFinder).onPressed, isNotNull);

    await tester.tap(sendBtnFinder);
    await tester.pumpAndSettle();
    expect(replies, ['先灰度 5% 观察 15 分钟再扩量']);
    expect(find.textContaining('发送失败'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('botgroup-ask-custom-input')),
      findsOneWidget,
    );

    // 3. 再次确认成功 -> 自动收起自定义输入区
    shouldSucceed = true;
    await tester.tap(sendBtnFinder);
    await tester.pumpAndSettle();
    expect(replies.length, 2);
    expect(find.byKey(const ValueKey('botgroup-ask-custom-input')), findsNothing);

    // 4. 总览 Sheet 内同样支持自定义输入直接发送
    final ctx = tester.element(find.byType(BotGroupAskUserCard));
    unawaitedSheetTest(
      ctx,
      onConfirm: (text) async {
        replies.add(text);
        return true;
      },
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-ask-overview-sheet')),
      findsOneWidget,
    );
    await tester.tap(
      find
          .descendant(
            of: find.byKey(const ValueKey('botgroup-ask-overview-sheet')),
            matching: find.byKey(
              const ValueKey('botgroup-ask-custom-option-btn'),
            ),
          ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('botgroup-ask-overview-custom-input')),
      '总览弹窗自定义决策',
    );
    await tester.pump();
    await tester.tap(
      find.byKey(const ValueKey('botgroup-ask-overview-custom-send-btn')),
    );
    await tester.pumpAndSettle();
    expect(replies.last, '总览弹窗自定义决策');
    expect(
      find.byKey(const ValueKey('botgroup-ask-overview-sheet')),
      findsNothing,
    );
  });

  testWidgets('BotGroupStatsModel 与 BotGroupDrawerTile 醒目展示待拍板标识及优先级信息条', (
    tester,
  ) async {
    final askGroup = BotGroupModel.fromJson({
      'id': 'group-ask',
      'name': '核心设计群',
      'members': const [],
      'stats': {
        'messageCount': 10,
        'latestSeq': 10,
        'activeWorkerCount': 1,
        'activeWorkerSummary': '后端正在分析',
        'pendingApprovalCount': 1,
        'pendingAsk': true,
        'pendingAskQuestion': '是否启用新的拍板主题方案？',
        'lastMessagePreview': '普通最新消息',
        'lastMessageSenderName': 'PM',
      },
    });
    expect(askGroup.stats.pendingAsk, isTrue);
    expect(askGroup.stats.pendingAskQuestion, '是否启用新的拍板主题方案？');
    expect(askGroup.stats.pendingApprovalCount, 1);

    final approvalOnlyGroup = BotGroupModel.fromJson({
      'id': 'group-approval',
      'name': '发布运维群',
      'members': const [],
      'stats': {
        'activeWorkerCount': 1,
        'activeWorkerSummary': '待你审批：Ops 请求执行敏感操作',
        'pendingApprovalCount': 1,
        'pendingAsk': false,
        'lastMessagePreview': '普通消息',
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Column(
            children: [
              BotGroupDrawerTile(group: askGroup, onOpen: () {}),
              BotGroupDrawerTile(group: approvalOnlyGroup, onOpen: () {}),
            ],
          ),
        ),
      ),
    );

    expect(
      find.byKey(const ValueKey('drawer-botgroup-pending-ask-group-ask')),
      findsOneWidget,
    );
    expect(find.text('待拍板'), findsOneWidget);
    expect(find.text('待拍板：是否启用新的拍板主题方案？'), findsOneWidget);

    expect(
      find.byKey(
        const ValueKey('drawer-botgroup-pending-approval-group-approval'),
      ),
      findsOneWidget,
    );
    expect(find.text('待审批'), findsOneWidget);
    expect(find.text('待你审批：Ops 请求执行敏感操作'), findsOneWidget);
  });
}

void unawaitedSheetTest(
  BuildContext context, {
  required BotGroupAskReplyCallback onConfirm,
}) {
  showBotGroupAskOverviewSheet(
    context,
    question: '总览弹窗自定义决策测试',
    options: const ['方案 1', '方案 2'],
    senderName: 'PM',
    onConfirmReply: onConfirm,
    onPrefillReply: (_) {},
  );
}
