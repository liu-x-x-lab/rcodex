import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/scheduled_task.dart';
import 'package:remote_vibecoding_mobile/screens/schedules_screen.dart';
import 'package:remote_vibecoding_mobile/screens/schedule_task_screen.dart';
import 'package:remote_vibecoding_mobile/screens/schedule_editor_screen.dart';
import 'package:remote_vibecoding_mobile/screens/schedule_run_screen.dart';
import 'package:remote_vibecoding_mobile/screens/settings_screen.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_quick_selector.dart';
import 'support/schedules_fixture.dart';
import 'support/settings_review.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(loadSettingsReviewFonts);
  final themes = {
    'light': AppThemeFactory.professionalLight(),
    'dark': AppThemeFactory.developerDark(),
    'warmPaper': AppThemeFactory.warmPaper(),
  };
  for (final locale in [AppLocalePreset.zh, AppLocalePreset.en]) {
    for (final theme in themes.entries) {
      for (final width in [320.0, 390.0]) {
        for (final scale in [1.0, 2.0]) {
          // 英文补查最紧凑布局；中文保留完整主题、宽度和字号矩阵。
          if (locale == AppLocalePreset.en && (width != 320 || scale != 2)) {
            continue;
          }
          for (final page in [
            'settings',
            'tasks',
            'task',
            'editor',
            'result',
            'running',
            'failure',
          ]) {
            testWidgets(
              '$page ${theme.key} ${width.toInt()} 字号$scale ${locale.name}',
              (tester) async {
                AppText.setLocalePreset(locale);
                addTearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));
                SharedPreferences.setMockInitialValues({});
                tester.view.physicalSize = Size(width, 800);
                tester.view.devicePixelRatio = 1;
                addTearDown(tester.view.resetPhysicalSize);
                addTearDown(tester.view.resetDevicePixelRatio);
                final repo = FakeSchedules()
                  ..currentTask = ScheduledTask.fromJson(
                    taskJson(
                      name: locale == AppLocalePreset.en
                          ? 'Daily development progress and pending issue review'
                          : '每日研发进度简报与待处理问题检查',
                    ),
                  );
                if (page == 'running') {
                  repo.detailData = detailsJson(active: true);
                }
                if (page == 'failure') {
                  repo.detailData = {
                    ...detailsJson(),
                    'run': {
                      ...(detailsJson()['run'] as Map),
                      'status': 'failed',
                      'errorCode': 'schedule_session_failed',
                    },
                    'failure': {
                      'code': 'assistant_empty_response',
                      'message': '模型未返回回复内容',
                    },
                    'search': {
                      'state': 'searched',
                      'count': 3,
                      'successCount': 2,
                      'complete': true,
                    },
                    'result': {'source': 'empty'},
                  };
                }
                final screen = switch (page) {
                  'settings' => SettingsScreen(
                    namespace: GatewayNamespace(
                      id: repo.namespaceId,
                      name: '研发空间',
                      config: repo.config,
                    ),
                    namespaceRepository: GatewayNamespaceRepository(),
                    storageService: LocalStorageService(),
                    onNamespaceChanged: (_) {},
                    serviceStatusLabel: '已连接',
                    lastRefreshAt: null,
                  ),
                  'tasks' => SchedulesScreen(repository: repo),
                  'task' => ScheduleTaskScreen(
                    repository: repo,
                    taskId: 'task',
                  ),
                  'editor' => ScheduleEditorScreen(
                    repository: repo,
                    task: repo.currentTask,
                  ),
                  _ => ScheduleRunScreen(repository: repo, runId: 'run'),
                };
                final key = GlobalKey();
                final nav = GlobalKey<NavigatorState>();
                await tester.pumpWidget(
                  RepaintBoundary(
                    key: key,
                    child: MaterialApp(
                      theme: theme.value,
                      debugShowCheckedModeBanner: false,
                      navigatorKey: nav,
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
                nav.currentState!.push(
                  MaterialPageRoute<Object?>(builder: (_) => screen),
                );
                await tester.pump();
                await tester.pump(const Duration(milliseconds: 600));
                await tester.pump(const Duration(milliseconds: 300));
                expect(tester.takeException(), isNull);
                if (page == 'settings') {
                  await tester.scrollUntilVisible(
                    find.text(AppText.currentCompact('定时任务')),
                    220,
                    scrollable: find.byType(Scrollable).first,
                  );
                  await tester.pump(const Duration(milliseconds: 500));
                }
                final label =
                    '$page-${theme.key}-${width.toInt()}-${scale.toInt()}x${locale == AppLocalePreset.en ? '-en' : ''}';
                await captureSettingsReview(tester, key, label);
                if (page == 'editor') {
                  await tester.scrollUntilVisible(
                    find.byType(SessionRuntimeQuickSelector),
                    250,
                    scrollable: find.byType(Scrollable).first,
                  );
                  await tester.pump(const Duration(milliseconds: 500));
                  expect(tester.takeException(), isNull);
                  await captureSettingsReview(tester, key, '$label-runtime');
                  await tester.scrollUntilVisible(
                    find.text(AppText.current('高级设置')),
                    220,
                    scrollable: find.byType(Scrollable).first,
                  );
                  await tester.tap(find.text(AppText.current('高级设置')));
                  await tester.pump(const Duration(milliseconds: 500));
                  await tester.drag(
                    find.byType(Scrollable).first,
                    const Offset(0, -400),
                  );
                  await tester.pump();
                  expect(tester.takeException(), isNull);
                }
                await tester.pumpWidget(const SizedBox());
              },
            );
          }
        }
      }
    }
  }
}
