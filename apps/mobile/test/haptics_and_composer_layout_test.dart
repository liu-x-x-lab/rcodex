import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/app_haptics.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/approval_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_composer_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_steer_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_session_tile.dart';
import 'package:remote_vibecoding_mobile/widgets/session_input_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_composer_bar.dart';

void main() {
  testWidgets('AppHaptics 三档语义分别映射到标准 Flutter 触觉等级', (tester) async {
    final calls = <String>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, (call) async {
          if (call.method == 'HapticFeedback.vibrate') {
            calls.add(call.arguments?.toString() ?? 'default');
          }
          return null;
        });
    addTearDown(
      () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, null),
    );

    AppHaptics.tick();
    AppHaptics.confirm();
    AppHaptics.action();
    await tester.pump();

    expect(calls, [
      'HapticFeedbackType.selectionClick',
      'HapticFeedbackType.lightImpact',
      'HapticFeedbackType.mediumImpact',
    ]);
  });

  testWidgets('三端输入栏多行换行时操作按钮贴近底部且发送/中断触发正确触觉', (
    tester,
  ) async {
    final calls = <String>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, (call) async {
          if (call.method == 'HapticFeedback.vibrate') {
            calls.add(call.arguments?.toString() ?? 'default');
          }
          return null;
        });
    addTearDown(
      () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, null),
    );

    // 1. SessionInputBar（会话对话输入栏）
    final sessionCtrl = TextEditingController(text: 'L1\nL2\nL3\nL4');
    addTearDown(sessionCtrl.dispose);
    var sessionSubmitted = 0;
    var sessionInterrupted = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: SessionInputBar(
              controller: sessionCtrl,
              enabled: true,
              submitting: false,
              canInterrupt: true,
              actionLabel: '发送',
              onOpenAddMenu: () {},
              onSubmit: () => sessionSubmitted += 1,
              onInterrupt: () => sessionInterrupted += 1,
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    final sessionFieldRect = tester.getRect(
      find.byKey(const ValueKey('session-composer-text-field')),
    );
    final sessionAddRect = tester.getRect(find.byTooltip('添加'));
    final sessionSendRect = tester.getRect(find.byTooltip('发送'));
    expect(sessionAddRect.center.dy, greaterThan(sessionFieldRect.center.dy));
    expect(sessionSendRect.center.dy, greaterThan(sessionFieldRect.center.dy));
    expect(
      (sessionAddRect.bottom - sessionSendRect.bottom).abs(),
      lessThanOrEqualTo(2),
    );

    await tester.tap(find.byTooltip('发送'));
    await tester.pump();
    expect(sessionSubmitted, 1);
    expect(calls, ['HapticFeedbackType.lightImpact']);

    sessionCtrl.clear();
    await tester.pump();
    await tester.tap(find.byTooltip('中断当前轮'));
    await tester.pump();
    expect(sessionInterrupted, 1);
    expect(calls.last, 'HapticFeedbackType.mediumImpact');

    // 2. BotGroupComposerBar（协作群输入栏）
    calls.clear();
    final groupCtrl = TextEditingController(text: 'L1\nL2\nL3\nL4');
    addTearDown(groupCtrl.dispose);
    var groupSubmitted = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: BotGroupComposerBar(
              controller: groupCtrl,
              members: const [],
              hintText: '输入协作消息',
              submitting: false,
              onSubmit: () => groupSubmitted += 1,
              onPickAttachments: () {},
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    final groupFieldRect = tester.getRect(
      find.byKey(const ValueKey('botgroup-composer-text-field')),
    );
    final groupAttachRect = tester.getRect(
      find.byKey(const ValueKey('botgroup-attach-button')),
    );
    final groupSendRect = tester.getRect(
      find.byKey(const ValueKey('botgroup-send-button')),
    );
    expect(groupAttachRect.center.dy, greaterThan(groupFieldRect.center.dy));
    expect(groupSendRect.center.dy, greaterThan(groupFieldRect.center.dy));
    expect(
      (groupAttachRect.bottom - groupSendRect.bottom).abs(),
      lessThanOrEqualTo(2),
    );

    await tester.tap(find.byKey(const ValueKey('botgroup-send-button')));
    await tester.pump();
    expect(groupSubmitted, 1);
    expect(calls, ['HapticFeedbackType.lightImpact']);

    // 3. TaskBotComposerBar（智能体输入栏）
    calls.clear();
    final botCtrl = TextEditingController(text: 'L1\nL2\nL3\nL4');
    addTearDown(botCtrl.dispose);
    var botSubmitted = 0;
    var botInterrupted = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: TaskBotComposerBar(
              controller: botCtrl,
              hintText: '输入指令',
              enabled: true,
              submitting: false,
              canInterrupt: true,
              onSubmit: () => botSubmitted += 1,
              onInterrupt: () => botInterrupted += 1,
              providerSelector: const SizedBox.shrink(),
              runtimeSelector: const SizedBox.shrink(),
              onPickAttachments: () {},
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    final botFieldRect = tester.getRect(
      find.byKey(const ValueKey('taskbot-composer-text-field')),
    );
    final botAttachRect = tester.getRect(
      find.byKey(const ValueKey('taskbot-attach-button')),
    );
    final botSendRect = tester.getRect(
      find.byKey(const ValueKey('taskbot-composer-action')),
    );
    expect(botAttachRect.center.dy, greaterThan(botFieldRect.center.dy));
    expect(botSendRect.center.dy, greaterThan(botFieldRect.center.dy));
    expect(
      (botAttachRect.bottom - botSendRect.bottom).abs(),
      lessThanOrEqualTo(2),
    );

    await tester.tap(find.byKey(const ValueKey('taskbot-composer-action')));
    await tester.pump();
    expect(botSubmitted, 1);
    expect(calls, ['HapticFeedbackType.lightImpact']);

    botCtrl.clear();
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('taskbot-composer-stop-button')));
    await tester.pump();
    expect(botInterrupted, 1);
    expect(calls.last, 'HapticFeedbackType.mediumImpact');

    // 验证三端均使用左 `+` 按钮、无外飘 InputChip，且协作群 `@` 浮层受 TapRegion 保护不触发误收键盘
    final mentionCtrl = TextEditingController();
    final mentionFocus = FocusNode();
    addTearDown(() {
      mentionCtrl.dispose();
      mentionFocus.dispose();
    });
    final mentionMember = BotGroupMemberModel.fromJson({
      'botId': 'bot-a',
      'name': '架构师',
      'handle': 'lead',
      'role': 'lead',
      'available': true,
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Column(
            children: [
              const Expanded(
                child: SizedBox(
                  key: ValueKey('messages-blank-area'),
                  width: double.infinity,
                ),
              ),
              BotGroupComposerBar(
                controller: mentionCtrl,
                focusNode: mentionFocus,
                members: [mentionMember],
                hintText: '输入协作消息',
                submitting: false,
                onSubmit: () {},
                onPickAttachments: () {},
              ),
            ],
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('botgroup-composer-text-field')));
    await tester.pump();
    mentionCtrl.value = const TextEditingValue(
      text: '@',
      selection: TextSelection.collapsed(offset: 1),
    );
    await tester.pump();
    expect(find.byKey(const ValueKey('botgroup-mention-popup')), findsOneWidget);
    expect(mentionFocus.hasFocus, isTrue);

    await tester.tap(find.text('架构师'));
    await tester.pump();
    expect(mentionCtrl.text, '@架构师 ');
    expect(mentionFocus.hasFocus, isTrue);

    await tester.tap(find.byKey(const ValueKey('messages-blank-area')));
    await tester.pump();
    expect(mentionFocus.hasFocus, isFalse);
  });

  testWidgets('长按会话项、权限审批与 Steer 切换均遵循分级触觉且普通点击静音', (
    tester,
  ) async {
    final calls = <String>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, (call) async {
          if (call.method == 'HapticFeedback.vibrate') {
            calls.add(call.arguments?.toString() ?? 'default');
          }
          return null;
        });
    addTearDown(
      () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, null),
    );

    const session = RemoteSessionModel(
      id: 'sess-1',
      provider: 'codex',
      title: '测试会话',
      workspacePath: '/tmp/ws',
      status: 'completed',
      command: 'codex',
      args: [],
      prompt: 'hi',
      createdAt: '2026-12-09T10:00:00Z',
      lastUpdatedAt: '2026-12-09T10:00:00Z',
    );
    var opened = 0;
    var menuShown = 0;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: SessionDrawerSessionTile(
            session: session,
            selected: false,
            onOpen: () => opened += 1,
            onShowActions: (_) => menuShown += 1,
          ),
        ),
      ),
    );

    await tester.tap(find.byType(SessionDrawerSessionTile));
    await tester.pump();
    expect(opened, 1);
    expect(calls, isEmpty);

    await tester.longPress(find.byType(SessionDrawerSessionTile));
    await tester.pump();
    expect(menuShown, 1);
    expect(calls, ['HapticFeedbackType.mediumImpact']);

    calls.clear();
    const approval = ApprovalRequestModel(
      id: 'ap-1',
      sessionId: 'sess-1',
      status: 'pending',
      summary: '执行命令',
      reason: '需要确认',
      createdAt: '2026-12-09T10:00:00Z',
    );
    String? resolvedDecision;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: ApprovalBottomSheet(
            approvals: const [approval],
            submitting: false,
            onResolve: (_, decision) async => resolvedDecision = decision,
          ),
        ),
      ),
    );
    await tester.tap(find.text('批准一次'));
    await tester.pump();
    expect(resolvedDecision, 'approved');
    expect(calls, ['HapticFeedbackType.mediumImpact']);

    calls.clear();
    final busyMember = BotGroupMemberModel.fromJson({
      'botId': 'bot-a',
      'displayName': 'A',
      'handle': 'a',
      'role': 'dev',
      'canSteer': true,
    });
    var toggled = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: BotGroupSteerPreviewBar(
            busyMentionedMembers: [busyMember],
            preferQueue: false,
            onTogglePreferQueue: () => toggled += 1,
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('botgroup-steer-toggle-btn')));
    await tester.pump();
    expect(toggled, 1);
    expect(calls, ['HapticFeedbackType.selectionClick']);
  });

  testWidgets('三端底部输入框单行文本与占位在常规与窄屏下均严格纵向居中对齐胶囊与圆钮', (
    tester,
  ) async {
    Future<void> verifyCentered({
      required Size viewport,
      required Widget child,
      required ValueKey<String> surfaceKey,
      required ValueKey<String> fieldKey,
    }) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: MediaQuery(
            data: MediaQueryData(size: viewport),
            child: Scaffold(
              body: Align(alignment: Alignment.bottomCenter, child: child),
            ),
          ),
        ),
      );
      await tester.pump();

      final surfaceRect = tester.getRect(find.byKey(surfaceKey));
      final editableRect = tester.getRect(
        find.descendant(
          of: find.byKey(fieldKey),
          matching: find.byType(EditableText),
        ),
      );
      expect(
        (editableRect.center.dy - surfaceRect.center.dy).abs(),
        lessThanOrEqualTo(1.5),
      );
    }

    for (final viewport in const [Size(360, 760), Size(412, 892)]) {
      for (final sample in const ['', '单行测试文本']) {
        final sessionCtrl = TextEditingController(text: sample);
        addTearDown(sessionCtrl.dispose);
        await verifyCentered(
          viewport: viewport,
          surfaceKey: const ValueKey('session-input-surface'),
          fieldKey: const ValueKey('session-composer-text-field'),
          child: SessionInputBar(
            controller: sessionCtrl,
            enabled: true,
            submitting: false,
            canInterrupt: false,
            actionLabel: '发送',
            onOpenAddMenu: () {},
            onSubmit: () {},
          ),
        );

        final groupCtrl = TextEditingController(text: sample);
        addTearDown(groupCtrl.dispose);
        await verifyCentered(
          viewport: viewport,
          surfaceKey: const ValueKey('botgroup-composer-surface'),
          fieldKey: const ValueKey('botgroup-composer-text-field'),
          child: BotGroupComposerBar(
            controller: groupCtrl,
            members: const [],
            hintText: '输入协作消息',
            submitting: false,
            onSubmit: () {},
            onPickAttachments: () {},
          ),
        );

        final botCtrl = TextEditingController(text: sample);
        addTearDown(botCtrl.dispose);
        await verifyCentered(
          viewport: viewport,
          surfaceKey: const ValueKey('taskbot-composer-surface'),
          fieldKey: const ValueKey('taskbot-composer-text-field'),
          child: TaskBotComposerBar(
            controller: botCtrl,
            hintText: '输入指令',
            enabled: true,
            submitting: false,
            canInterrupt: false,
            onSubmit: () {},
            onInterrupt: () {},
            providerSelector: const SizedBox.shrink(),
            runtimeSelector: const SizedBox.shrink(),
            onPickAttachments: () {},
          ),
        );
      }
    }
  });
}
