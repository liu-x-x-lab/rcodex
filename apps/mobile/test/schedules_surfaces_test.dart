import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/screens/schedules_screen.dart';
import 'package:remote_vibecoding_mobile/screens/schedule_editor_screen.dart';
import 'package:remote_vibecoding_mobile/screens/schedule_run_screen.dart';
import 'package:remote_vibecoding_mobile/screens/schedule_task_screen.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'support/schedules_fixture.dart';
import 'support/settings_review.dart';

void main() {
  setUp(() => WidgetController.hitTestWarningShouldBeFatal = true);
  tearDown(() => WidgetController.hitTestWarningShouldBeFatal = false);
  setUpAll(loadSettingsReviewFonts);
  final themes = {
    'light': AppThemeFactory.professionalLight(),
    'dark': AppThemeFactory.developerDark(),
    'warmPaper': AppThemeFactory.warmPaper(),
  };
  const scenes = [
    'runs',
    'filters',
    'mode',
    'trigger',
    'provider',
    'channels',
    'target',
    'model',
    'advanced',
    'process',
    'actions',
    'confirm',
    'delete',
    'discard',
    'date',
    'time',
  ];
  for (final theme in themes.entries) {
    for (final large in [false, true]) {
      for (final english in [false, true]) {
        if (english && (theme.key != 'light' || !large)) continue;
        for (final scene in scenes) {
          testWidgets('$scene ${theme.key} large=$large en=$english 安全区', (
            tester,
          ) async {
            final width = large ? 320.0 : 390.0;
            final height = large ? 640.0 : 844.0;
            final scale = large ? 2.0 : 1.0;
            tester.view.physicalSize = Size(width, height);
            tester.view.devicePixelRatio = 1;
            const safe = FakeViewPadding(top: 44, bottom: 34);
            tester.view.padding = safe;
            tester.view.viewPadding = safe;
            addTearDown(tester.view.reset);
            AppText.setLocalePreset(
              english ? AppLocalePreset.en : AppLocalePreset.zh,
            );
            addTearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));
            final repo = FakeSchedules();
            final key = GlobalKey();
            final nav = GlobalKey<NavigatorState>();
            await tester.pumpWidget(
              RepaintBoundary(
                key: key,
                child: MaterialApp(
                  theme: theme.value,
                  navigatorKey: nav,
                  debugShowCheckedModeBanner: false,
                  locale: Locale(english ? 'en' : 'zh'),
                  supportedLocales: const [Locale('en'), Locale('zh')],
                  localizationsDelegates: GlobalMaterialLocalizations.delegates,
                  builder: (context, child) => MediaQuery(
                    data: MediaQuery.of(
                      context,
                    ).copyWith(textScaler: TextScaler.linear(scale)),
                    child: child!,
                  ),
                  home: const SizedBox(),
                ),
              ),
            );
            final page = switch (scene) {
              'runs' || 'filters' => SchedulesScreen(repository: repo),
              'actions' ||
              'confirm' ||
              'delete' => ScheduleTaskScreen(repository: repo, taskId: 'task'),
              'process' => ScheduleRunScreen(repository: repo, runId: 'run'),
              _ => ScheduleEditorScreen(
                repository: repo,
                task: scene == 'mode' || scene == 'target'
                    ? null
                    : repo.currentTask,
              ),
            };
            nav.currentState!.push(
              MaterialPageRoute<void>(builder: (_) => page),
            );
            Future<void> settle() async {
              await tester.pump();
              await tester.pump(const Duration(milliseconds: 600));
              await tester.pump(const Duration(milliseconds: 300));
            }

            await settle();
            Future<void> tap(String zh) async {
              final target = find.text(AppText.current(zh));
              await tester.scrollUntilVisible(
                target,
                200,
                scrollable: find.byType(Scrollable).first,
              );
              await tester.ensureVisible(target);
              await settle();
              await tester.tap(target);
              await settle();
            }

            switch (scene) {
              case 'runs':
                await tap('执行记录');
              case 'filters':
                await tester.tap(
                  find.byKey(const ValueKey('schedule-status-filter')),
                );
                await settle();
              case 'mode':
                await tap('执行方式');
              case 'trigger':
                await tap('重复规则');
              case 'provider':
                await tap('Agent Provider');
              case 'channels':
                await tap('通知渠道');
              case 'target':
                await tap('执行方式');
                await tap('会话巡检');
                await tap('目标会话');
              case 'model':
                final target = find.byTooltip(AppText.current('选择模型、速度和推理强度'));
                await tester.scrollUntilVisible(
                  target,
                  200,
                  scrollable: find.byType(Scrollable).first,
                );
                await tester.ensureVisible(target);
                await settle();
                await tester.tap(target);
                await settle();
                final panel = find.byKey(
                  const ValueKey('session-runtime-menu-background'),
                );
                expect(panel, findsOneWidget);
                final rect = tester.getRect(panel);
                expect(rect.left, greaterThanOrEqualTo(12));
                expect(rect.right, lessThanOrEqualTo(width - 12));
                expect(rect.top, greaterThanOrEqualTo(44 + 8));
                expect(rect.bottom, lessThanOrEqualTo(height - 34 - 8));
                // 先列模型，选中后在同一浮层展示该模型的原生推理档位。
                expect(
                  find.byKey(const ValueKey('session-runtime-model-panel')),
                  findsOneWidget,
                );
                expect(
                  find.byKey(const ValueKey('session-runtime-model-button')),
                  findsNothing,
                );
                await tester.tap(find.text('a1').last);
                await settle();
                expect(
                  find.byKey(const ValueKey('session-runtime-control-panel')),
                  findsOneWidget,
                );
                expect(
                  find.byKey(
                    const ValueKey('session-runtime-effort-stop-default'),
                  ),
                  findsNothing,
                );
                final controlsRect = tester.getRect(panel);
                expect(controlsRect.left, greaterThanOrEqualTo(12));
                expect(controlsRect.right, lessThanOrEqualTo(width - 12));
                expect(controlsRect.top, greaterThanOrEqualTo(44 + 8));
                expect(controlsRect.bottom, lessThanOrEqualTo(height - 34 - 8));
              case 'advanced':
                await tap('高级设置');
                await tester.ensureVisible(
                  find.text(AppText.current('最长执行时间（秒）')),
                );
                await settle();
              case 'process':
                await tap('执行过程');
                await tap('读取项目进展');
              case 'actions':
                await tester.tap(find.byTooltip(AppText.current('任务操作')));
                await settle();
              case 'confirm':
                await tap('立即执行');
              case 'delete':
                await tester.tap(find.byTooltip(AppText.current('任务操作')));
                await settle();
                await tap('删除任务');
              case 'discard':
                await tester.enterText(
                  find.byKey(const ValueKey('schedule-field-name-assistant')),
                  'draft',
                );
                await settle();
                await tester.tap(find.byType(BackButton));
                await settle();
              case 'date':
                await tap('重复规则');
                await tap('单次');
                await tap('执行时间');
                if (large) {
                  expect(find.byType(InputDatePickerFormField), findsOneWidget);
                }
              case 'time':
                await tap('执行时间');
                if (large) {
                  expect(
                    find.descendant(
                      of: find.byType(Dialog),
                      matching: find.byType(TextFormField),
                    ),
                    findsNWidgets(2),
                  );
                }
            }
            expect(tester.takeException(), isNull);
            final sheet = find.byKey(const ValueKey('app-modal-sheet-surface'));
            if (const [
              'filters',
              'mode',
              'trigger',
              'provider',
              'channels',
              'target',
              'actions',
            ].contains(scene)) {
              expect(sheet, findsOneWidget);
            }
            if (const [
              'confirm',
              'delete',
              'discard',
              'date',
              'time',
            ].contains(scene)) {
              expect(find.byType(Dialog), findsOneWidget);
            }
            if (sheet.evaluate().isNotEmpty) {
              final rect = tester.getRect(sheet);
              // 窄屏收紧外距，正文仍需至少 12dp 内距。
              final inset = width < 360 ? 8.0 : 12.0;
              expect(rect.left, inset);
              expect(rect.right, width - inset);
              for (final text
                  in find
                      .descendant(of: sheet, matching: find.byType(Text))
                      .evaluate()) {
                final content = tester.getRect(find.byWidget(text.widget));
                expect(content.left, greaterThanOrEqualTo(rect.left + 12));
                expect(content.right, lessThanOrEqualTo(rect.right - 12));
              }
              expect(rect.top, greaterThanOrEqualTo(44));
              expect(rect.bottom, lessThanOrEqualTo(height - 34 - inset));
              // 标题和最后一项均可通过同一弹层滚动到达，未挤出屏幕。
              final scroll = find
                  .descendant(of: sheet, matching: find.byType(Scrollable))
                  .first;
              if (scroll.evaluate().isNotEmpty) {
                final position = tester.state<ScrollableState>(scroll).position;
                position.jumpTo(position.maxScrollExtent);
                await settle();
                expect(tester.takeException(), isNull);
                position.jumpTo(0);
                await settle();
              }
            }
            expect(repo.saves + repo.changes + repo.starts, 0);
            await captureSettingsReview(
              tester,
              key,
              '$scene-${theme.key}-${width.toInt()}-${scale.toInt()}x-${english ? 'en' : 'zh'}-safe',
            );
            await tester.pumpWidget(const SizedBox());
          });
        }
      }
    }
  }
}
