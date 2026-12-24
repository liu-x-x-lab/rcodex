import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/hidden_session_management_controls.dart';
import 'session_screen_sources.dart';

void main() {
  testWidgets('隐藏任务选择图标不增加复选框列', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Row(
            children: [
              HiddenSessionSelectionIndicator(selected: false, enabled: true),
              HiddenSessionSelectionIndicator(selected: true, enabled: true),
              HiddenSessionSelectionIndicator(selected: false, enabled: false),
            ],
          ),
        ),
      ),
    );

    expect(find.byType(Checkbox), findsNothing);
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
    expect(find.byIcon(Icons.circle_outlined), findsOneWidget);
    expect(find.byIcon(Icons.block_rounded), findsOneWidget);
  });

  testWidgets('底部批量删除操作显示数量且无选择时禁用', (tester) async {
    var deleteCalls = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: HiddenSessionBatchDeleteBar(
            selectedCount: 0,
            deleting: false,
            onDelete: () => deleteCalls += 1,
          ),
        ),
      ),
    );

    expect(find.text('删除 0 项'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.delete_outline_rounded));
    expect(deleteCalls, 0);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: HiddenSessionBatchDeleteBar(
            selectedCount: 2,
            deleting: false,
            onDelete: () => deleteCalls += 1,
          ),
        ),
      ),
    );
    await tester.tap(find.text('删除 2 项'));
    expect(deleteCalls, 1);
  });

  test('SessionsScreen 保留隐藏任务管理和整行多选', () {
    final source = sessionsSourceCode();

    final state = File(
      'lib/features/sessions/state/hidden_session_selection_controller.dart',
    ).readAsStringSync();
    final tile = File(
      'lib/features/sessions/ui/session_drawer_list_widgets.dart',
    ).readAsStringSync();
    final tab = File(
      'lib/features/sessions/ui/session_drawer_sessions_tab.dart',
    ).readAsStringSync();
    expect(state, contains('_managing = false'));
    expect(state, contains('Set<String> _ids'));
    expect(source, contains('void _enterHiddenSessionManagement('));
    expect(tile, contains('onTap: managing'));
    expect(source, contains('canBatchDeleteHiddenSession(session)'));
    expect(state, contains('void toggleAll('));
    expect(source, contains('HiddenSessionBatchDeleteBar('));
    expect(tab, contains('HiddenSessionSectionHeader('));
    expect(state, contains('_expanded = true'));
    expect(state, contains('result.failures.keys.toSet()'));
    expect(source, contains('duration: AppMotion.resolve('));
  });
}
