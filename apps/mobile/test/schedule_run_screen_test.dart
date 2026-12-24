import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/screens/schedule_run_screen.dart';
import 'package:remote_vibecoding_mobile/models/scheduled_run.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'support/schedules_fixture.dart';

void main() {
  tearDown(AppToast.dismiss);
  testWidgets('窄屏大字下直接显示失败原因和检索情况，技术码保留折叠', (tester) async {
    tester.view.physicalSize = const Size(320, 720);
    tester.view.devicePixelRatio = 1;
    tester.view.padding = const FakeViewPadding(left: 16, top: 24, bottom: 24);
    tester.view.viewPadding = const FakeViewPadding(
      left: 16,
      top: 24,
      bottom: 24,
    );
    addTearDown(tester.view.reset);
    final repo = FakeSchedules()
      ..detailData = {
        ...detailsJson(),
        'run': {
          ...(detailsJson()['run'] as Map),
          'status': 'failed',
          'errorCode': 'schedule_session_failed',
        },
        'failure': {'code': 'assistant_empty_response', 'message': '模型未返回回复内容'},
        'search': {
          'state': 'searched',
          'count': 3,
          'successCount': 2,
          'complete': true,
        },
        'result': {'source': 'empty'},
      };
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(2)),
          child: child!,
        ),
        home: ScheduleRunScreen(repository: repo, runId: 'failed'),
      ),
    );
    await tester.pumpAndSettle();
    final failure = find.text('模型未返回回复内容，已尝试恢复一次。请稍后重试或切换模型。');
    expect(failure, findsOneWidget);
    final box = tester.getRect(failure);
    expect(box.left, greaterThanOrEqualTo(32));
    expect(box.right, lessThanOrEqualTo(304));
    await tester.scrollUntilVisible(
      find.text('已搜索 3 次，取得来源 2 次'),
      180,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('schedule_session_failed'), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('旧运行无法确认检索时不误报未搜索，通知失败不替代模型原因', (tester) async {
    final repo = FakeSchedules()
      ..detailData = {
        ...detailsJson(),
        'run': {...(detailsJson()['run'] as Map), 'status': 'failed'},
        'failure': {
          'code': 'assistant_upstream_error',
          'message': '模型请求失败（HTTP 400）：模型配置不支持',
        },
        'search': {'state': 'unknown', 'count': 0, 'complete': false},
        'notifications': [
          {'name': '微信', 'status': 'failed', 'errorCode': 'ilink_send_failed'},
        ],
      };
    await tester.pumpWidget(
      MaterialApp(
        home: ScheduleRunScreen(repository: repo, runId: 'old-failed'),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('模型请求失败（HTTP 400）：模型配置不支持'), findsOneWidget);
    expect(find.text('历史记录不足，无法确认检索状态'), findsOneWidget);
    expect(find.text('本次未调用搜索'), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('长结果完整复制保留换行空格，未把摘要当成正文', (tester) async {
    final text = '  标题\n\n${List.filled(6000, '结果 ').join()}\n\n  结尾  ';
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String;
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
    final repo = FakeSchedules()
      ..detailData = {
        ...detailsJson(),
        'result': {'source': 'output', 'content': text, 'revision': 'long'},
      };
    await tester.pumpWidget(
      MaterialApp(
        home: ScheduleRunScreen(repository: repo, runId: 'long'),
      ),
    );
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byTooltip('复制结果'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('复制结果'));
    await tester.pumpAndSettle();
    expect(copied, text);
    expect(find.byKey(const ValueKey('app-toast')), findsOneWidget);
    // 等待真实提示的自动收起，确保清理发生在测试框架的计时器检查之前。
    await tester.pump(AppToast.defaultDuration);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('app-toast')), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('过期详情响应不覆盖切换后的运行', (tester) async {
    final repo = FakeSchedules()
      ..pendingDetails = Completer<ScheduledRunDetails>();
    final old = repo.pendingDetails!;
    await tester.pumpWidget(
      MaterialApp(
        home: ScheduleRunScreen(repository: repo, runId: 'old'),
      ),
    );
    await tester.pump();
    repo.pendingDetails = null;
    repo.detailData = {
      ...detailsJson(id: 'new'),
      'result': {'source': 'output', 'content': '新的结果'},
    };
    await tester.pumpWidget(
      MaterialApp(
        home: ScheduleRunScreen(repository: repo, runId: 'new'),
      ),
    );
    await tester.pumpAndSettle();
    old.complete(
      ScheduledRunDetails.fromJson({
        ...detailsJson(id: 'old'),
        'result': {'source': 'output', 'content': '旧的结果'},
      }),
    );
    await tester.pumpAndSettle();
    expect(find.text('新的结果'), findsOneWidget);
    expect(find.text('旧的结果'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('进入执行会话关闭管理路由并发送正确空间请求', (tester) async {
    final repo = FakeSchedules();
    final nav = GlobalKey<NavigatorState>();
    await tester.pumpWidget(
      MaterialApp(
        navigatorKey: nav,
        home: const Scaffold(body: Text('会话列表')),
      ),
    );
    nav.currentState!.push(
      MaterialPageRoute<void>(builder: (_) => const Scaffold(body: Text('设置'))),
    );
    await tester.pumpAndSettle();
    nav.currentState!.push(
      MaterialPageRoute<void>(
        builder: (_) => ScheduleRunScreen(repository: repo, runId: 'run'),
      ),
    );
    await tester.pumpAndSettle();
    final future = ServiceRegistry.sessionOpenRequest.requests.first;
    await tester.scrollUntilVisible(
      find.text('查看会话'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('查看会话'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('查看会话'));

    await tester.pumpAndSettle();
    final request = await future;
    expect(request.namespaceId, 'space-a');
    expect(request.sessionId, 'execution');
    expect(find.text('会话列表'), findsOneWidget);
    expect(find.text('执行详情'), findsNothing);
  });
  testWidgets('通知未结束继续刷新，终态停止，手动刷新保留正文', (tester) async {
    final repo = FakeSchedules()..detailData = detailsJson(notify: true);
    await tester.pumpWidget(
      MaterialApp(
        home: ScheduleRunScreen(repository: repo, runId: 'run'),
      ),
    );
    await tester.pumpAndSettle();
    expect(repo.detailReads, 1);
    await tester.pump(const Duration(seconds: 3));
    await tester.pump();
    expect(repo.detailReads, 2);
    repo.detailData = {
      ...detailsJson(),
      'result': {'source': 'output', 'revision': 'result-1', 'unchanged': true},
      'entries': [],
      'historyUnchanged': true,
    };
    await tester.pump(const Duration(seconds: 3));
    await tester.pump();
    expect(repo.detailReads, 3);
    expect(repo.known!.content, contains('今日进展'));
    await tester.pump(const Duration(seconds: 30));
    expect(repo.detailReads, 3);
    await tester.tap(find.byTooltip('刷新'));
    await tester.pumpAndSettle();
    expect(repo.detailReads, 4);
    expect(find.text('今日进展'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('切换执行清空旧正文和过程，并传递新运行', (tester) async {
    final repo = FakeSchedules();
    await tester.pumpWidget(
      MaterialApp(
        home: ScheduleRunScreen(repository: repo, runId: 'run'),
      ),
    );
    await tester.pumpAndSettle();
    repo.detailData = {
      ...detailsJson(id: 'new'),
      'result': {'source': 'empty'},
      'entries': [],
    };
    await tester.pumpWidget(
      MaterialApp(
        home: ScheduleRunScreen(repository: repo, runId: 'new'),
      ),
    );
    await tester.pumpAndSettle();
    expect(repo.known, null);
    expect(find.text('今日进展'), findsNothing);
    expect(find.text('本次执行没有保留可读结果。'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('摘要、截断和会话已清理分别说明', (tester) async {
    final repo = FakeSchedules()
      ..detailData = {
        ...detailsJson(),
        'historyState': 'session_removed',
        'result': {'source': 'summary', 'content': '保留的摘要', 'truncated': true},
      };
    await tester.pumpWidget(
      MaterialApp(
        home: ScheduleRunScreen(repository: repo, runId: 'run'),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('此记录仅保留结果摘要。'), findsOneWidget);
    expect(find.textContaining('结果较长'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.textContaining('执行会话已清理'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('查看会话'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
}
