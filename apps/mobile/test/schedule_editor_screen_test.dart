import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/scheduled_task.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/screens/schedule_editor_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_quick_selector.dart';
import 'support/schedules_fixture.dart';

void main() {
  Future<void> open(
    WidgetTester tester,
    FakeSchedules repo, {
    bool existing = true,
  }) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => Navigator.push<ScheduledTask>(
                context,
                MaterialPageRoute(
                  builder: (_) => ScheduleEditorScreen(
                    repository: repo,
                    task: existing ? repo.currentTask : null,
                  ),
                ),
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
  }

  testWidgets('保存只覆盖编辑字段，高级参数和任务版本保留', (tester) async {
    final repo = FakeSchedules();
    await open(tester, repo);
    await tester.enterText(
      find.byKey(const ValueKey('schedule-field-name-assistant')),
      '新的简报',
    );
    await tester.tap(find.byTooltip('保存任务'));
    await tester.pumpAndSettle();
    expect(repo.saves, 1);
    expect(repo.saved!['name'], '新的简报');
    expect(repo.saved!['maxRuntimeSeconds'], 1800);
    expect(repo.saved!['deliveryMode'], 'source_session');
    expect(repo.saved!['expiresAt'], '2027-01-01T00:00:00Z');
    expect(repo.savedExisting!.version, 7);
    expect(find.text('open'), findsOneWidget);
  });
  testWidgets('新建任务通过共享模型面板选模型，保存前不写业务', (tester) async {
    final repo = FakeSchedules();
    await open(tester, repo, existing: false);
    await tester.enterText(
      find.byKey(const ValueKey('schedule-field-name-assistant')),
      '新建日报',
    );
    await tester.enterText(
      find.byKey(const ValueKey('schedule-field-prompt-assistant')),
      '检查项目进度',
    );
    await tester.scrollUntilVisible(
      find.text('重复规则'),
      250,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('重复规则'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('每日'));
    await tester.pump();
    await tester.scrollUntilVisible(
      find.text('Agent Provider'),
      250,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('Agent Provider'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('服务 A'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byType(SessionRuntimeQuickSelector));
    await tester.tap(find.byTooltip('选择模型、速度和推理强度'));
    await tester.pumpAndSettle();
    // 定时任务入口直接列出具体模型，不再经过旧的参数汇总页。
    expect(
      find.byKey(const ValueKey('session-runtime-model-panel')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('session-runtime-model-button')),
      findsNothing,
    );
    await tester.tap(find.text('a1').last);
    await tester.pumpAndSettle();
    // 点击面板外关闭，只更新草稿。
    await tester.tapAt(const Offset(10, 70));
    await tester.pumpAndSettle();
    expect(repo.saves, 0);
    await tester.tap(find.byTooltip('保存任务'));
    await tester.pumpAndSettle();
    expect(repo.saves, 1);
    expect(repo.savedExisting, null);
    expect(repo.saved!['model'], 'a1');
    expect(repo.saved!['providerConfigId'], 'a');
    expect((repo.saved!['trigger'] as Map)['type'], 'cron');
  });

  testWidgets('会话巡检选择真实会话，继承模型并移除独立执行配置', (tester) async {
    final repo = FakeSchedules();
    await open(tester, repo, existing: false);
    await tester.enterText(
      find.byKey(const ValueKey('schedule-field-name-assistant')),
      '巡检',
    );
    await tester.enterText(
      find.byKey(const ValueKey('schedule-field-prompt-assistant')),
      '检查当前任务',
    );
    await tester.scrollUntilVisible(
      find.text('执行方式'),
      250,
      scrollable: find.byType(Scrollable).first,
    );
    // 输入框的滚动动画结束后，再定位到未被底部保存栏遮挡的位置。
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('执行方式'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('执行方式'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('会话巡检'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('目标会话'));
    await tester.tap(find.text('目标会话'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('项目自动巡检'));
    await tester.pumpAndSettle();
    expect(find.byType(SessionRuntimeQuickSelector), findsNothing);
    await tester.tap(find.byTooltip('保存任务'));
    await tester.pumpAndSettle();
    expect(repo.saved!['executionMode'], 'heartbeat');
    expect(repo.saved!['targetSessionId'], 'target');
    expect(repo.saved!.containsKey('deliveryMode'), false);
    expect(repo.saved!.containsKey('permissionMode'), false);
  });
  testWidgets('冲突不覆盖也不关闭编辑，保留输入', (tester) async {
    final repo = FakeSchedules()
      ..saveError = const GatewayApiException(
        message: '任务已被修改，请刷新后核对。',
        code: 'schedule_version_conflict',
      );
    await open(tester, repo);
    await tester.enterText(
      find.byKey(const ValueKey('schedule-field-name-assistant')),
      '本地草稿',
    );
    await tester.tap(find.byTooltip('保存任务'));
    await tester.pumpAndSettle();
    expect(repo.saves, 1);
    expect(find.text('本地草稿'), findsOneWidget);
    expect(find.textContaining('已被修改'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('返回确认草稿，取消面板不写任务；模型使用共享快捷面板', (tester) async {
    final repo = FakeSchedules();
    await open(tester, repo);
    await tester.enterText(
      find.byKey(const ValueKey('schedule-field-name-assistant')),
      '未保存名称',
    );
    await tester.pump();
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('放弃未保存的修改？'), findsOneWidget);
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.byType(SessionRuntimeQuickSelector),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.byType(DropdownButtonFormField<String>), findsNothing);
    await tester.tap(find.text('Agent Provider'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('服务 B'));
    await tester.pumpAndSettle();
    expect(repo.saves, 0);
    final selector = tester.widget<SessionRuntimeQuickSelector>(
      find.byType(SessionRuntimeQuickSelector),
    );
    expect(selector.providerConfigId, 'b');
    expect(selector.selectedModel, null);
    expect(selector.reasoningEffort, null);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('通知选择取消不修改渠道，清空可仅保存记录', (tester) async {
    final repo = FakeSchedules();
    await open(tester, repo);
    await tester.scrollUntilVisible(
      find.text('通知渠道'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('通知渠道'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(CheckboxListTile, '我的微信'));
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(find.text('我的微信'), findsOneWidget);
    await tester.tap(find.text('通知渠道'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(CheckboxListTile, '我的微信'));
    await tester.tap(find.text('完成'));
    await tester.pumpAndSettle();
    expect(find.text('仅保留执行记录'), findsOneWidget);
    await tester.tap(find.byTooltip('保存任务'));
    await tester.pumpAndSettle();
    expect(repo.saved!['notificationMode'], 'none');
    expect(repo.saved!['notificationChannelIds'], isEmpty);
  });
}
