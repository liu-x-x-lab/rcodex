import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/hidden_session_selection_controller.dart';

void main() {
  final rows = [
    for (final id in ['a', 'b', 'c'])
      RemoteSessionModel.fromJson({
        'id': id,
        'hiddenAt': '2026-01-01',
        'status': id == 'c' ? 'running' : 'completed',
      }),
  ];
  test('隐藏任务全选、反选、部分失败后仅重试失败项', () async {
    final c = HiddenSessionSelectionController();
    addTearDown(c.dispose);
    c.enter(rows.first);
    expect(c.ids, {'a'});
    c.exit();
    expect(c.managing, isFalse);
    c.enter();
    c.toggle(rows[1]);
    expect(c.ids, {'b'});
    c.toggleAll(rows);
    expect(c.ids, {'a', 'b'});
    c.toggleAll(rows);
    expect(c.ids, isEmpty);
    c.toggleAll(rows);
    await c.deleteSelected(
      sessions: () => rows,
      confirm: (n) async => n == 2,
      onStart: () {},
      deleteSession: (id) async {
        if (id == 'b') throw Exception();
      },
    );
    expect(c.ids, {'b'});
    expect(c.managing, isTrue);
    await c.deleteSelected(
      sessions: () => rows,
      confirm: (n) async => n == 1,
      onStart: () {},
      deleteSession: (id) async {
        expect(id, 'b');
      },
    );
    expect(c.managing, isFalse);
  });
  test('确认期间切换空间不执行删除', () async {
    final c = HiddenSessionSelectionController()..enter(rows.first);
    final gate = Completer<bool>();
    final task = c.deleteSelected(
      sessions: () => rows,
      confirm: (_) => gate.future,
      onStart: () => fail('已销毁'),
      deleteSession: (_) async => fail('已销毁'),
    );
    c.dispose();
    gate.complete(true);
    expect(await task, isNull);
  });

  test('确认期间选择冻结，确认后全不可删和空全选均清空并通知', () async {
    final c = HiddenSessionSelectionController()..enter(rows.first);
    addTearDown(c.dispose);
    var count = 0;
    c.addListener(() => count++);
    var list = rows;
    await c.deleteSelected(
      sessions: () => list,
      confirm: (_) async {
        c.exit();
        c.enter(rows[1]);
        c.toggle(rows.first);
        c.toggleAll(rows);
        expect(c.ids, {'a'});
        expect(count, 0);
        list = [rows.last];
        return true;
      },
      onStart: () => fail('不可删除'),
      deleteSession: (_) async => fail('不可删除'),
    );
    expect(c.ids, isEmpty);
    expect(count, 1);
    c.enter(rows.first);
    c.toggleAll(list);
    expect(c.ids, isEmpty);
    expect(count, 3);
  });
}
