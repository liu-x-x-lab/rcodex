import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'session_screen_sources.dart';

void main() {
  final turn = File(
    'lib/features/session_detail/state/session_turn_submission_controller.dart',
  ).readAsStringSync();
  final recovery = File(
    'lib/features/session_detail/state/session_turn_recovery.dart',
  ).readAsStringSync();
  final controls = File(
    'lib/features/session_detail/ui/session_detail_fork_sheet.dart',
  ).readAsStringSync();
  final runtime = File(
    'lib/features/session_detail/state/session_runtime_config_controller.dart',
  ).readAsStringSync();
  test('SessionDetailScreen 的追问入口在任何前置 await 前使用单飞闸门', () {
    final source = turn + recovery;

    expect(
      source,
      contains(
        'final SingleFlightGate _followUpSubmissionGate = SingleFlightGate();',
      ),
    );
    expect(
      source,
      contains('await _followUpSubmissionGate.run(_submitFollowUpOnce);'),
    );
    expect(source, contains('Future<void> _submitFollowUpOnce() async {'));
    expect(source, contains('await reconcileAfterSubmissionFailure();'));
    expect(
      source,
      contains('Future<void> reconcileAfterSubmissionFailure() async'),
    );
    expect(
      source,
      contains('final activeRefresh = live.activeSessionSyncFuture;'),
    );
    expect(source, contains('await activeRefresh;'));
  });

  test('发送新需求直接进入 Store，不先重置会话数据窗口', () {
    final source = turn + recovery;
    final methodStart = source.indexOf(
      'Future<void> _submitFollowUpOnce() async {',
    );
    final methodEnd = source.indexOf(
      'Future<void> reconcileAfterSubmissionFailure()',
      methodStart,
    );
    expect(methodStart, greaterThanOrEqualTo(0));
    expect(methodEnd, greaterThan(methodStart));

    final methodSource = source.substring(methodStart, methodEnd);
    expect(methodSource, isNot(contains('_returnToLatest')));
    expect(methodSource, contains('data.appendOptimistic('));
    expect(methodSource, isNot(contains('_messages = [')));
  });

  test('绑定 Provider 异常会阻止详情页发起新执行但保留旧会话兼容路径', () {
    final source = sessionDetailSourceCode();

    expect(source, contains('_dependencies.agentProviderRepository'));
    expect(source, contains('runtime.providerBindingAllowsExecution'));
    expect(source, contains('if (!runtime.providerBindingAllowsExecution)'));
    expect(runtime, contains('fallbackProvider: provider'));
  });

  test('续问、插话、中断和运行配置统一按 Provider 能力判断', () {
    final source = sessionDetailSourceCode();

    expect(
      source,
      contains('runtime.providerCapabilities.actions.canContinue'),
    );
    expect(source, contains('runtime.providerCapabilities.actions.canSteer'));
    expect(
      source,
      contains('runtime.providerCapabilities.actions.canInterrupt'),
    );
    expect(
      source,
      contains('runtime.providerCapabilities.actions.canUpdateRuntimeConfig'),
    );
    expect(source, contains('runtime.providerCapabilities.actions.canRebuild'));
    expect(runtime, contains('filterRuntimeConfigForProvider(draft)'));
    expect(
      controls,
      contains('_runtime.providerCapabilities.runtimeConfig.permissionModes'),
    );
  });
}
