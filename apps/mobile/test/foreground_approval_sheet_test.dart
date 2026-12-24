import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/sessions/ui/foreground_approval_sheet.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

void main() {
  const pending = ApprovalRequestModel(
    id: 'a',
    sessionId: 's',
    status: 'pending',
    summary: '清理文件',
    command: 'rm -rf example',
    reason: '',
    createdAt: '',
  );
  Future<void> open(
    WidgetTester t, {
    bool internal = true,
    bool Function()? current,
    Future<List<ApprovalRequestModel>> Function()? fetch,
    Future<ApprovalRequestModel> Function(String)? resolve,
    ValueChanged<RemoteSessionModel?>? opened,
  }) async {
    await t.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                final target = await showModalBottomSheet<RemoteSessionModel>(
                  context: context,
                  isScrollControlled: true,
                  builder: (_) => ForegroundApprovalSheet(
                    sessionId: 's',
                    approvalId: 'a',
                    current: current ?? () => true,
                    fetchSession: () async => RemoteSessionModel.fromJson({
                      'id': 's',
                      'title': '测试任务',
                      if (internal) 'internalOrigin': 'taskbot',
                    }),
                    fetchPending: fetch ?? () async => [pending],
                    resolve: resolve ?? (_) => fail('不应提交'),
                  ),
                );
                opened?.call(target);
              },
              child: const Text('查看'),
            ),
          ),
        ),
      ),
    );
    await t.tap(find.text('查看'));
    await t.pumpAndSettle();
  }

  testWidgets('列表外普通会话回传目标', (t) async {
    RemoteSessionModel? target;
    await open(
      t,
      internal: false,
      opened: (s) => target = s,
      fetch: () => fail('不应加载隐藏任务'),
    );
    expect(target?.id, 's');
  });
  testWidgets('隐藏任务保留高危长按，拒绝防重入，提交失败先重新核对', (t) async {
    var calls = 0, loads = 0;
    final result = Completer<ApprovalRequestModel>();
    await open(
      t,
      fetch: () async => ++loads == 1 ? [pending] : [],
      resolve: (decision) {
        expect(decision, 'rejected');
        calls++;
        return result.future;
      },
    );
    expect(find.text('长按批准执行'), findsOneWidget);
    expect(find.text('总是允许'), findsNothing);
    await t.tap(find.text('拒绝'));
    await t.tap(find.text('拒绝'));
    expect(calls, 1);
    result.completeError(Exception());
    await t.pumpAndSettle();
    expect(find.text('提交审批失败'), findsOneWidget);
    await t.tap(find.text('重试'));
    await t.pumpAndSettle();
    expect(find.text('该事项已失效'), findsOneWidget);
    expect(calls, 1);
  });
  testWidgets('切空间后旧响应不能显示或提交', (t) async {
    var current = true;
    await open(
      t,
      current: () => current,
      fetch: () async {
        current = false;
        return [pending];
      },
    );
    expect(find.text('拒绝'), findsNothing);
    expect(find.text('该事项已失效'), findsOneWidget);
  });

  testWidgets('审批标识相同但会话不同不能操作', (t) async {
    await open(
      t,
      fetch: () async => [
        const ApprovalRequestModel(
          id: 'a',
          sessionId: 'other',
          status: 'pending',
          summary: '其他任务',
          reason: '',
          createdAt: '',
        ),
      ],
    );
    expect(find.text('该事项已失效'), findsOneWidget);
    expect(find.text('拒绝'), findsNothing);
  });
  testWidgets('拒绝成功关闭弹层且不跳转内部会话', (t) async {
    var closed = false;
    await open(
      t,
      resolve: (_) async => const ApprovalRequestModel(
        id: 'a',
        sessionId: 's',
        status: 'rejected',
        summary: '',
        reason: '',
        createdAt: '',
      ),
      opened: (s) {
        expect(s, isNull);
        closed = true;
      },
    );
    await t.tap(find.text('拒绝'));
    await t.pumpAndSettle();
    expect(closed, isTrue);
  });
}
