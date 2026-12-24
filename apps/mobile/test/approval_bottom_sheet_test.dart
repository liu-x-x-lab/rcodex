import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';
import 'package:remote_vibecoding_mobile/widgets/approval_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

void main() {
  testWidgets('混合待办保留回答入口，已失效授权不能继续操作', (t) async {
    t.view.physicalSize = const Size(320, 640);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    const request = ApprovalRequestModel(
      id: 'request',
      sessionId: 's',
      status: 'pending',
      summary: '检查',
      reason: '',
      createdAt: '',
      command: 'git status',
    );
    var answered = false;
    Widget build(bool pending) => MaterialApp(
      theme: AppThemeFactory.warmPaper(),
      home: Scaffold(
        body: ApprovalBottomSheet(
          approvals: [if (pending) request],
          submitting: false,
          onResolve: (_, _) async => fail('不应提交'),
          inputs: [
            TextButton(
              onPressed: () => answered = true,
              child: const Text('回答问题'),
            ),
          ],
        ),
      ),
    );
    await t.pumpWidget(build(true));
    expect(find.text('批准一次'), findsOneWidget);
    await t.pumpWidget(build(false));
    expect(find.text('批准一次'), findsNothing);
    await t.tap(find.text('回答问题'));
    expect(answered, isTrue);
  });
  testWidgets('授权在短屏双倍字号下仍可滚动到批准按钮', (tester) async {
    tester.view.physicalSize = const Size(320, 480);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    String? decision;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(2)),
          child: child!,
        ),
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              child: const Text('打开'),
              onPressed: () => showAppModalBottomSheet<void>(
                context: context,
                isScrollControlled: true,
                builder: (_) => ApprovalBottomSheet(
                  approvals: const [
                    ApprovalRequestModel(
                      id: 'review',
                      sessionId: 'review',
                      status: 'pending',
                      summary: '读取工作区中的项目状态',
                      reason: '确认当前改动',
                      createdAt: '2026-10-16T00:00:00Z',
                      command: 'git status --short',
                      cwd: '/workspace/a-very-long-directory-name/project',
                      requestMethod: 'item/commandExecution/requestApproval',
                    ),
                  ],
                  submitting: false,
                  onResolve: (_, value) async => decision = value,
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.ensureVisible(find.text('批准一次'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('批准一次'));
    await tester.pumpAndSettle();
    expect(decision, 'approved');
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'approval bottom sheet highlights primary action and hides debug details',
    (WidgetTester tester) async {
      final decisions = <String>[];
      const approval = ApprovalRequestModel(
        id: 'approval-1',
        sessionId: 'session-1',
        status: 'pending',
        summary: 'item/commandExecution/requestApproval',
        reason: 'Codex 请求执行命令',
        createdAt: '2026-05-21T10:00:00Z',
        command: '/bin/bash -lc "git status --short"',
        cwd: '/data/remote_vibecoding_app',
        requestMethod: 'item/commandExecution/requestApproval',
        threadId: 'thread-1',
        turnId: 'turn-1',
        itemId: 'item-1',
        backendRequestId: '0',
      );

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: ApprovalBottomSheet(
              approvals: const [approval],
              submitting: false,
              providerDisplayName: '我的 DSH',
              onResolve: (approval, decision) async {
                decisions.add(decision);
              },
            ),
          ),
        ),
      );

      expect(find.text('需要你的授权'), findsOneWidget);
      expect(find.text('我的 DSH 正在等待确认，处理后会继续当前任务。'), findsOneWidget);
      expect(find.text('命令执行'), findsOneWidget);
      expect(find.text('批准一次'), findsOneWidget);
      expect(find.text('总是允许'), findsOneWidget);
      expect(find.text('拒绝'), findsOneWidget);
      expect(find.text('调试字段'), findsNothing);

      await tester.tap(find.text('批准一次'));
      await tester.pump();
      expect(decisions, ['approved']);

      await tester.tap(find.text('查看技术细节'));
      await tester.pumpAndSettle();
      expect(find.text('调试字段'), findsOneWidget);
    },
  );

  testWidgets('Antigravity 授权标签与弹层内错误提示正常渲染', (tester) async {
    const readApproval = ApprovalRequestModel(
      id: 'agy-read',
      sessionId: 'session-agy',
      status: 'pending',
      summary: 'Read README.md',
      reason: 'Antigravity 请求执行此操作',
      createdAt: '2026-11-25T10:00:00Z',
      requestMethod: 'antigravity/request_permission:read',
    );
    const editApproval = ApprovalRequestModel(
      id: 'agy-edit',
      sessionId: 'session-agy',
      status: 'pending',
      summary: 'Edit main.dart',
      reason: 'Antigravity 请求执行此操作',
      createdAt: '2026-11-25T10:01:00Z',
      requestMethod: 'antigravity/request_permission:edit',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ApprovalBottomSheet(
            approvals: const [readApproval, editApproval],
            submitting: false,
            providerDisplayName: 'Antigravity',
            errorMessage: '授权提交失败，请重试',
            onResolve: (_, _) async {},
          ),
        ),
      ),
    );

    expect(find.text('文件读取'), findsOneWidget);
    expect(find.text('文件变更'), findsOneWidget);
    expect(find.text('授权提交失败，请重试'), findsOneWidget);
  });

  testWidgets('DevEco Code 授权标签按操作类型正确渲染', (tester) async {
    const execApproval = ApprovalRequestModel(
      id: 'dc-exec',
      sessionId: 'session-dc',
      status: 'pending',
      summary: 'Run tests',
      reason: 'DevEco Code 请求执行此操作',
      createdAt: '2026-11-27T10:00:00Z',
      command: 'npm test',
      requestMethod: 'deveco-code/request_permission:execute',
    );
    const readApproval = ApprovalRequestModel(
      id: 'dc-read',
      sessionId: 'session-dc',
      status: 'pending',
      summary: 'Read pubspec.yaml',
      reason: 'DevEco Code 请求执行此操作',
      createdAt: '2026-11-27T10:01:00Z',
      requestMethod: 'deveco-code/request_permission:read',
    );
    const editApproval = ApprovalRequestModel(
      id: 'dc-edit',
      sessionId: 'session-dc',
      status: 'pending',
      summary: 'Edit main.dart',
      reason: 'DevEco Code 请求执行此操作',
      createdAt: '2026-11-27T10:02:00Z',
      requestMethod: 'deveco-code/request_permission:edit',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ApprovalBottomSheet(
            approvals: const [execApproval, readApproval, editApproval],
            submitting: false,
            providerDisplayName: 'DevEco Code',
            onResolve: (_, _) async {},
          ),
        ),
      ),
    );

    expect(find.text('命令执行'), findsOneWidget);
    expect(find.text('文件读取'), findsOneWidget);
    expect(find.text('文件变更'), findsOneWidget);
  });
}
