import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_workspace_branch_controller.dart';
import 'dart:async';
import 'package:remote_vibecoding_mobile/models/workspace_git_status.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';

void main() {
  testWidgets('计时函数晚到或移除时不空跑', (tester) async {
    final c = SessionWorkspaceBranchController(
      fetch: (_) => throw UnimplementedError(),
      foreground: () => true,
    );
    addTearDown(c.dispose);
    var ticks = 0;
    c.clock.addListener(() => ticks++);
    c.syncTimer(true, onStopped: () {});
    await tester.pump(const Duration(seconds: 2));
    expect(ticks, 0);
    c.elapsedAt = (_) => Duration.zero;
    await tester.pump(const Duration(seconds: 1));
    expect(ticks, 1);
    c.elapsedAt = null;
    await tester.pump(const Duration(seconds: 2));
    expect(ticks, 1);
  });
  test('跨目录旧响应不可覆盖新分支，同目录短期复用', () async {
    final a = Completer<WorkspaceGitStatusModel>();
    var calls = 0;
    WorkspaceGitStatusModel status(String name) =>
        WorkspaceGitStatusModel.fromJson({
          'state': 'repository',
          'branch': name,
        });
    final c = SessionWorkspaceBranchController(
      fetch: (p) {
        calls++;
        return p == '/a' ? a.future : Future.value(status('new'));
      },
      foreground: () => true,
    );
    addTearDown(c.dispose);
    RemoteSessionModel session(String p) =>
        RemoteSessionModel.fromJson({'id': p, 'workspacePath': p});
    final first = c.refresh(session('/a'));
    await c.refresh(session('/b'));
    a.complete(status('old'));
    await first;
    await c.refresh(session('/b'));
    expect(c.branch, 'new');
    expect(calls, 2);
  });
  testWidgets('后台暂停，秒表不触发分支监听，停止后回收', (tester) async {
    var active = true;
    var ticks = 0;
    var page = 0;
    var stops = 0;
    final c = SessionWorkspaceBranchController(
      fetch: (_) => throw UnimplementedError(),
      foreground: () => active,
    );
    c.addListener(() => page++);
    c.elapsedAt = (_) => Duration(seconds: ++ticks);
    c.syncTimer(true, onStopped: () => stops++);
    await tester.pump(const Duration(seconds: 1));
    expect(c.turnElapsed.value, const Duration(seconds: 2));
    active = false;
    await tester.pump(const Duration(seconds: 1));
    expect(ticks, 2);
    active = true;
    c.resume();
    expect(ticks, 3);
    c.syncTimer(false, onStopped: () => stops++);
    expect(c.turnElapsed.value, isNull);
    expect(page, 0);
    expect(stops, 1);
    c.dispose();
  });
}
