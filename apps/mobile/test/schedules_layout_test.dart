import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/screens/schedules_screen.dart';
import 'package:remote_vibecoding_mobile/screens/schedule_editor_screen.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/app_sheet_content.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_surface.dart';
import 'package:remote_vibecoding_mobile/widgets/schedules/schedule_picker_sheet.dart';
import 'support/schedules_fixture.dart';

void main() {
  Future<void> open(
    WidgetTester tester,
    Widget page, {
    Size size = const Size(390, 844),
    double scale = 1,
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    const safe = FakeViewPadding(top: 44, left: 24, bottom: 34);
    tester.view.padding = safe;
    tester.view.viewPadding = safe;
    addTearDown(tester.view.reset);
    final nav = GlobalKey<NavigatorState>();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        navigatorKey: nav,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(scale)),
          child: child!,
        ),
        home: const SizedBox(),
      ),
    );
    nav.currentState!.push(MaterialPageRoute<void>(builder: (_) => page));
    await tester.pumpAndSettle();
  }

  testWidgets('页签区分导航与筛选，任务内容避开侧边安全区', (tester) async {
    final repo = FakeSchedules();
    await open(tester, SchedulesScreen(repository: repo));
    expect(find.byType(TabBar), findsOneWidget);
    expect(find.byType(ChoiceChip), findsNothing);
    final title = tester.getRect(find.text(repo.currentTask.name));
    expect(title.left, greaterThanOrEqualTo(24 + 16));
    expect(title.right, lessThanOrEqualTo(390 - 16));
    expect(repo.changes, 0);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('高级设置标题与字段均留在表面内侧，保存避开手势区', (tester) async {
    final repo = FakeSchedules();
    await open(
      tester,
      ScheduleEditorScreen(repository: repo, task: repo.currentTask),
    );
    await tester.scrollUntilVisible(
      find.text('高级设置'),
      280,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.ensureVisible(find.text('高级设置'));
    await tester.pumpAndSettle();
    final title = tester.getRect(find.text('高级设置'));
    final tile = tester.getRect(
      find
          .ancestor(of: find.text('高级设置'), matching: find.byType(ExpansionTile))
          .first,
    );
    expect(title.left - tile.left, greaterThanOrEqualTo(16));
    await tester.tap(find.text('高级设置'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('连续失败停用次数'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    final save = tester.getRect(find.byTooltip('保存任务'));
    expect(save.bottom, lessThanOrEqualTo(844 - 34 - 12));
    expect(save.height, greaterThanOrEqualTo(48));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('任务名称比规则和时间有更明确的文字层级，平板居中限宽', (tester) async {
    final repo = FakeSchedules();
    await open(
      tester,
      SchedulesScreen(repository: repo),
      size: const Size(1024, 900),
    );
    final title = tester.widget<Text>(find.text(repo.currentTask.name));
    final next = tester.widget<Text>(find.textContaining('下次 '));
    expect(title.style!.fontSize, greaterThan(next.style!.fontSize!));
    expect(
      title.style!.fontWeight!.value,
      greaterThan(next.style!.fontWeight!.value),
    );
    final surface = tester.getRect(find.byType(SettingsSurface).first);
    expect(surface.width, lessThanOrEqualTo(680));
    expect(surface.left, greaterThan(100));
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('小屏大字编辑时键盘、输入字段、保存操作互不遮挡', (tester) async {
    final repo = FakeSchedules();
    await open(
      tester,
      ScheduleEditorScreen(repository: repo, task: repo.currentTask),
      size: const Size(320, 640),
      scale: 2,
    );
    final field = find.byKey(const ValueKey('schedule-field-name-assistant'));
    await tester.tap(field);
    tester.view.viewInsets = const FakeViewPadding(bottom: 240);
    tester.view.padding = const FakeViewPadding(top: 44, left: 24);
    await tester.pumpAndSettle();
    await tester.ensureVisible(field);
    await tester.pumpAndSettle();
    final save = tester.getRect(find.byTooltip('保存任务'));
    expect(save.bottom, lessThanOrEqualTo(640 - 240 - 12));
    expect(save.height, greaterThanOrEqualTo(48));
    expect(tester.getRect(field).bottom, lessThanOrEqualTo(save.top - 8));
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('带键盘的选择面板留足左右与底部空间，末项和完成按钮可达', (tester) async {
    await open(
      tester,
      Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () => showAppModalBottomSheet<void>(
              context: context,
              isScrollControlled: true,
              builder: (context) => SchedulePickerSheet(
                title: '选择目标会话',
                expand: true,
                header: const TextField(
                  decoration: InputDecoration(hintText: '筛选'),
                ),
                itemCount: 50,
                itemBuilder: (context, index) =>
                    AppSheetOption(title: Text('会话 $index'), onTap: () {}),
                footer: FilledButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('完成'),
                ),
              ),
            ),
            child: const Text('open'),
          ),
        ),
      ),
      size: const Size(320, 640),
      scale: 2,
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    tester.view.viewInsets = const FakeViewPadding(bottom: 240);
    tester.view.padding = const FakeViewPadding(top: 44, left: 24);
    await tester.pumpAndSettle();
    final surface = find.byKey(const ValueKey('app-modal-sheet-surface'));
    final rect = tester.getRect(surface);
    // 320dp 窄屏保留 8dp 悬浮外距，安全区和正文内距另算。
    const inset = 8.0;
    expect(rect.left, 24 + inset);
    expect(rect.right, 320 - inset);
    expect(rect.bottom, lessThanOrEqualTo(640 - 240 - inset));
    final search = tester.getRect(find.byType(TextField));
    expect(search.left, greaterThanOrEqualTo(24 + inset + 12));
    expect(search.right, lessThanOrEqualTo(320 - inset - 12));
    final scroll = tester.state<ScrollableState>(
      find.descendant(of: surface, matching: find.byType(Scrollable)).first,
    );
    scroll.position.jumpTo(scroll.position.maxScrollExtent);
    await tester.pumpAndSettle();
    final finish = tester.getRect(find.widgetWithText(FilledButton, '完成'));
    final last = tester.getRect(find.text('会话 49'));
    expect(last.top, greaterThanOrEqualTo(rect.top));
    expect(last.bottom, lessThanOrEqualTo(finish.top));
    expect(finish.left, greaterThanOrEqualTo(24 + inset + 12));
    expect(finish.right, lessThanOrEqualTo(320 - inset - 12));
    expect(finish.bottom, lessThanOrEqualTo(rect.bottom - 16));
    expect(finish.top, greaterThanOrEqualTo(rect.top));
    await tester.tap(find.text('完成'));
    await tester.pumpAndSettle();
    expect(surface, findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });
}
