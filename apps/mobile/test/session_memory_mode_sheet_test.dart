import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_detail_actions_controller.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/ui/session_detail_action_sheets.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_action_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_memory_mode_sheet.dart';
import 'session_detail_controller_fixture.dart';

void main() {
  testWidgets('操作窗退场后贴顶栏展示记忆菜单，点外取消，整行即切一次', (tester) async {
    final fixture = DetailFixture();
    addTearDown(fixture.dispose);
    final key = GlobalKey();
    final actions = SessionDetailActionsController();
    addTearDown(actions.dispose);
    final errors = <String>[];
    final initial = fixture.current();
    Future<void> save(bool enabled) => actions.saveSettings(
      () => fixture.data.runtime.saveMemory(enabled),
      data: fixture.data,
      rebuild: false,
      replace: (_) async => fail('记忆设置不替换会话'),
      onSuccess: () => fail('请求失败时不能回报成功'),
      onError: errors.add,
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Align(
            alignment: Alignment.topRight,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Builder(
                builder: (page) => IconButton(
                  key: key,
                  icon: const Icon(Icons.more_vert),
                  onPressed: () async {
                    final action = await chooseDetailAction(
                      page,
                      fixture.current(),
                      fixture.data.runtime,
                      false,
                      false,
                      false,
                    );
                    if (action != SessionDetailAction.memoryMode ||
                        !page.mounted) {
                      return;
                    }
                    final choice = await chooseDetailMemory(
                      page,
                      fixture.current(),
                      key.currentContext,
                    );
                    if (choice != null) await save(choice);
                  },
                ),
              ),
            ),
          ),
        ),
      ),
    );
    final trigger = find.byKey(key);
    final menu = find.byKey(const ValueKey('session-memory-menu'));
    for (final cancel in [true, false]) {
      await tester.tap(trigger);
      await tester.pumpAndSettle();
      await tester.tap(find.text('记忆设置'));
      await tester.pump();
      expect(menu, findsNothing);
      await tester.pumpAndSettle();
      expect(find.byType(SessionActionSheet), findsNothing);
      expect(
        tester.getRect(menu).top,
        closeTo(tester.getRect(trigger).bottom + 8, 1),
      );
      expect(
        tester.getRect(menu).right,
        closeTo(tester.getRect(trigger).right, 1),
      );
      expect(
        find.byKey(const ValueKey('apply-session-memory-mode')),
        findsNothing,
      );
      if (cancel) {
        await tester.tapAt(const Offset(10, 10));
      } else {
        await tester.tap(find.text('本会话使用记忆'));
      }
      await tester.pumpAndSettle();
      expect(menu, findsNothing);
      expect(fixture.api.calls, hasLength(cancel ? 0 : 1));
    }
    final call = fixture.api.calls.single;
    expect(call.memberName, #updateSessionMemoryMode);
    expect(call.namedArguments[#sessionId], initial.id);
    expect(call.namedArguments[#enabled], initial.memoryMode != 'enabled');
    expect(fixture.data.runtime.updatingMemoryMode, isTrue);
    await save(true);
    expect(fixture.api.calls, hasLength(1));
    fixture.api.result.completeError(Exception('保存失败'));
    await tester.pumpAndSettle();
    expect(errors, ['保存失败']);
    expect(fixture.current().memoryMode, initial.memoryMode);
    expect(fixture.changes, isEmpty);
    expect(fixture.data.runtime.updatingMemoryMode, isFalse);
  });
  testWidgets('会话记忆设置返回用户选择', (tester) async {
    bool? result;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                result = await showSessionMemoryModeSheet(
                  context: context,
                  enabled: false,
                );
              },
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('session-memory-mode-switch')),
      findsOneWidget,
    );
    await tester.tap(find.byType(Switch));
    expect(
      find.byKey(const ValueKey('apply-session-memory-mode')),
      findsNothing,
    );
    await tester.pumpAndSettle();

    expect(result, true);
  });
}
