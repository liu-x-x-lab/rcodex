import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/app_action_sheet_kit.dart';

void main() {
  testWidgets('操作菜单禁用项静默，普通操作和危险操作分别触发对应反馈', (tester) async {
    final effects = <String>[];
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'HapticFeedback.vibrate') {
        effects.add(call.arguments as String);
      }
      return null;
    });
    addTearDown(
      () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
    );
    final taps = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              const AppActionSheetHeader(title: '操作'),
              AppActionSheetQuickGrid(
                items: [
                  AppActionSheetQuickItem(
                    icon: Icons.add,
                    label: '新建',
                    onTap: () => taps.add('新建'),
                  ),
                ],
              ),
              AppActionSheetRow(
                icon: Icons.edit,
                title: '编辑',
                onTap: () => taps.add('编辑'),
              ),
              AppActionSheetRow(
                icon: Icons.share,
                title: '分享',
                enabled: false,
                onTap: () => taps.add('分享'),
              ),
              AppActionSheetDangerTile(
                icon: Icons.delete,
                label: '删除',
                onTap: () => taps.add('删除'),
              ),
            ],
          ),
        ),
      ),
    );
    for (final label in ['新建', '编辑', '分享', '删除']) {
      await tester.tap(find.text(label));
      await tester.pump();
    }
    expect(taps, ['新建', '编辑', '删除']);
    expect(effects, [
      'HapticFeedbackType.selectionClick',
      'HapticFeedbackType.selectionClick',
      'HapticFeedbackType.mediumImpact',
    ]);
  });
}
