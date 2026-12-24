import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_detail_actions_controller.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'session_detail_controller_fixture.dart';

void main() {
  test('替换会话期间阻止重入，页面保留时恢复保存能力', () async {
    final f = DetailFixture();
    addTearDown(f.dispose);
    final c = SessionDetailActionsController();
    addTearDown(c.dispose);
    final gate = Completer<void>();
    final entered = Completer<void>();
    var calls = 0;
    Future<void> save() => c.saveSettings(
      () async => detailSession(),
      data: f.data,
      rebuild: true,
      replace: (_) async {
        calls++;
        if (!entered.isCompleted) entered.complete();
        await gate.future;
      },
      onSuccess: () => fail('替换后不应继续更新原会话'),
      onError: fail,
    );
    final pending = save();
    await entered.future;
    expect(c.savingSettings, isTrue);
    await save();
    expect(calls, 1);
    gate.complete();
    await pending;
    expect(c.savingSettings, isFalse);
    await save();
    expect(calls, 2);
    expect(c.savingSettings, isFalse);
  });

  test('分叉不重入，离开原会话后只更新列表', () async {
    final c = SessionDetailActionsController();
    addTearDown(c.dispose);
    final gate = Completer<RemoteSessionModel>();
    var current = true, calls = 0, changes = 0;
    Future<void> branch() => c.branchSession(
      choose: () {
        calls++;
        return gate.future;
      },
      sameConnection: () => true,
      isCurrent: () => current,
      changed: (_) => changes++,
      open: (_) async => fail('不可抢占新会话'),
      onError: fail,
    );
    final pending = branch();
    await branch();
    current = false;
    gate.complete(detailSession(id: 'branch'));
    await pending;
    expect(calls, 1);
    expect(changes, 1);
    expect(c.branchingSession, isFalse);
  });
  test('设置保存防重，失败解锁，释放后忽略回执', () async {
    final f = DetailFixture();
    addTearDown(f.dispose);
    final c = SessionDetailActionsController();
    var calls = 0;
    final errors = <String>[];
    var gate = Completer<RemoteSessionModel>();
    Future<void> save() => c.saveSettings(
      () {
        calls++;
        return gate.future;
      },
      data: f.data,
      rebuild: false,
      replace: (_) async {},
      onSuccess: () {},
      onError: errors.add,
    );
    final first = save();
    await save();
    expect(calls, 1);
    gate.completeError(Exception('拒绝'));
    await first;
    expect(c.savingSettings, isFalse);
    expect(errors, ['拒绝']);
    gate = Completer();
    final second = save();
    gate.complete(detailSession());
    await second;
    expect(f.changes, hasLength(1));
    gate = Completer();
    final last = save();
    c.dispose();
    gate.complete(detailSession());
    await last;
    expect(f.changes, hasLength(1));
  });
  test('文件撤销只更新对应回合且防止重复打开', () async {
    final c = SessionDetailActionsController();
    addTearDown(c.dispose);
    final gate = Completer<String>();
    final pending = c.revertTurnFiles('a', () => gate.future);
    await c.revertTurnFiles('b', () async => fail('重复弹窗'));
    gate.complete('undone');
    await pending;
    expect(c.undoneFileTurns, {'a'});
    await c.revertTurnFiles('a', () async => 'ready');
    expect(c.undoneFileTurns, isEmpty);
  });
  testWidgets('新搜索结果替换旧高亮计时，四秒复位且释放即取消', (tester) async {
    final c = SessionDetailActionsController();
    c.openMessageSearch();
    expect(c.searchOpen, isTrue);
    c.jumpToSearchHit('a');
    await tester.pump(const Duration(seconds: 3));
    c.jumpToSearchHit('b');
    c.closeMessageSearch();
    expect(c.searchOpen, isFalse);
    await tester.pump(const Duration(seconds: 1));
    expect(c.searchTargetTimestamp, 'b');
    await tester.pump(const Duration(seconds: 3));
    expect(c.searchTargetTimestamp, isNull);
    c.jumpToSearchHit('c');
    c.dispose();
  });
}
