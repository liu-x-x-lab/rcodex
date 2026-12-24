import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_editor_sheet.dart';

void main() {
  Finder key(String name) => find.byKey(ValueKey('botgroup-$name'));
  for (final (width, count, dark) in [
    (320.0, 2, false),
    (390.0, 13, true),
    (320.0, 12, true),
    (390.0, 2, false),
  ]) {
    testWidgets('编辑协作群 ${width}dp $count 人成员权限、退出、选择与移出保护', (tester) async {
      await tester.binding.setSurfaceSize(Size(width, 720));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final bots = List.generate(
        count + 1,
        (i) => TaskBotModel.fromJson({
          'id': 'm$i',
          'name': '成员$i 超长名称用于校验窄屏徽章布局',
          'provider': 'codex',
          'model': 'long-model-name',
          'description': '负责领域 $i',
        }),
      );
      final group = BotGroupModel.fromJson({
        'id': 'g',
        'name': '测试群',
        'workspacePath': '/home/long/workspace/project',
        'members': [
          for (int i = 0; i < count; i++)
            {'botId': 'm$i', 'role': i == 0 ? 'lead' : 'ops', 'handle': 'm$i'},
        ],
      });
      Map<String, dynamic>? result;
      await tester.pumpWidget(
        MaterialApp(
          theme: !dark
              ? AppThemeFactory.warmPaper()
              : AppThemeFactory.warmCharcoal(),
          home: Scaffold(
            body: Builder(
              builder: (ctx) => TextButton(
                onPressed: () async {
                  result = await showAppModalBottomSheet<Map<String, dynamic>>(
                    context: ctx,
                    enableDrag: false,
                    showDragHandle: false,
                    isScrollControlled: true,
                    maxHeightRatio: 0.85,
                    builder: (_) => BotGroupEditorSheet(
                      availableBots: bots,
                      initialGroup: group,
                    ),
                  );
                },
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      );
      Future<void> tap(Finder f) async {
        await tester.ensureVisible(f);
        await tester.pumpAndSettle();
        await tester.tap(f);
        await tester.pumpAndSettle();
      }

      await tap(find.text('打开'));
      expect(tester.getSize(key('editor-member-row-m0')).height, 58);
      expect(find.byType(Switch), findsNothing);
      await tap(key('editor-manage-members-btn'));
      final search = key('member-picker-search');
      await tester.enterText(search, '负责领域 $count');
      await tester.pumpAndSettle();
      final extra = key('member-check-m$count');
      expect(tester.widget<Checkbox>(extra).onChanged == null, count >= 12);
      if (count >= 12) {
        expect(find.text('$count/12'), findsWidgets);
        await tap(key('member-picker-confirm'));
        await tap(key('editor-save-btn'));
        expect(result!['members'], hasLength(count));
        return;
      }
      await tap(extra);
      await tap(key('member-picker-close'));
      expect(key('editor-member-row-m2'), findsNothing);
      final remove = key('member-detail-remove-btn');
      final done = key('member-detail-done-btn');
      final lead = key('editor-member-row-m0');
      final ops = key('editor-member-row-m1');
      await tap(lead);
      expect(key('member-lead-switch-m0'), findsNothing);
      expect(
        tester.widget<Switch>(key('member-write-switch-m0')).onChanged,
        isNull,
      );
      await tap(remove);
      await tap(key('editor-undo-remove-btn'));
      expect(lead, findsOneWidget);
      await tap(ops);
      await tap(key('member-lead-switch-m1'));
      await tap(done);
      await tap(lead);
      await tap(key('member-lead-switch-m0'));
      await tap(done);
      await tap(ops);
      await tap(key('member-write-switch-m1'));
      await tester.enterText(key('member-focus-m1'), '新' * 301);
      await tester.pumpAndSettle();
      expect(find.text('300/300'), findsOneWidget);
      await tap(find.text('恢复默认简介'));
      await tester.enterText(key('member-focus-m1'), '新专长');
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      await tap(find.text('继续编辑'));
      await tap(key('editor-save-btn'));
      final members = (result!['members'] as List).cast<Map<String, dynamic>>();
      expect(members.first['role'], 'lead');
      expect(members.last['role'], 'ops');
      expect(members.last['focus'], '新专长');
      await tap(find.text('打开'));
      await tap(ops);
      await tap(remove);
      await tester.pump(const Duration(seconds: 6));
      await tester.pumpAndSettle();
      expect(key('editor-undo-remove-bar'), findsNothing);
      await tap(lead);
      expect(tester.widget<TextButton>(remove).onPressed, isNull);
      await tap(done);
      await tap(key('editor-manage-members-btn'));
      await tap(key('member-check-m0'));
      expect(
        tester.widget<FilledButton>(key('member-picker-confirm')).onPressed,
        isNull,
      );
      await tap(key('member-picker-close'));
      await tester.drag(find.text('编辑协作群'), const Offset(0, 90));
      await tester.pumpAndSettle();
      await tap(find.text('继续编辑'));
      await tap(find.text('取消'));
      await tap(find.text('放弃修改'));
      expect(find.byType(BotGroupEditorSheet), findsNothing);
    });
  }
}
