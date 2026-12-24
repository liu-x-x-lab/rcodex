import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/input_request.dart';
import 'package:remote_vibecoding_mobile/services/input_request_interaction_controller.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/agent_provider_type_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/input_request_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_memory_mode_sheet.dart';
import 'support/settings_review.dart';

void main() {
  setUpAll(loadSettingsReviewFonts);
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.system));
  for (final option in [
    ('provider', 390.0, 1.0, false, false),
    ('provider', 320.0, 2.0, true, true),
    ('memory', 390.0, 1.0, false, false),
    ('memory', 320.0, 2.0, true, true),
    ('question', 320.0, 1.0, false, false),
  ]) {
    testWidgets(
      '实际底部弹层 ${option.$1} ${option.$2}dp ${option.$3}x dark=${option.$4}',
      (tester) async {
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = Size(option.$2, 844);
        tester.view.padding = const FakeViewPadding(top: 24, bottom: 16);
        tester.view.viewPadding = const FakeViewPadding(top: 24, bottom: 16);
        addTearDown(tester.view.resetDevicePixelRatio);
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetPadding);
        addTearDown(tester.view.resetViewPadding);
        addTearDown(tester.view.resetViewInsets);
        AppText.setLocalePreset(
          option.$5 ? AppLocalePreset.en : AppLocalePreset.zh,
        );
        final captureKey = GlobalKey();
        final controller = InputRequestInteractionController();
        final request = InputRequestModel.fromJson({
          'id': 'style-question',
          'sessionId': 's',
          'status': 'pending',
          'questions': [
            {
              'id': 'q',
              'question': '希望保留哪些交互细节？',
              'options': [],
              'isOther': true,
            },
          ],
        });
        // 仅在本测试体内打开真实阴影，退出前恢复 Flutter 测试环境约束。
        final previousShadows = debugDisableShadows;
        debugDisableShadows = false;
        try {
          await tester.pumpWidget(
            RepaintBoundary(
              key: captureKey,
              child: MaterialApp(
                debugShowCheckedModeBanner: false,
                theme: option.$4
                    ? AppThemeFactory.developerDark()
                    : AppThemeFactory.professionalLight(),
                builder: (context, child) => MediaQuery(
                  data: MediaQuery.of(
                    context,
                  ).copyWith(textScaler: TextScaler.linear(option.$3)),
                  child: child!,
                ),
                home: Scaffold(
                  body: Builder(
                    builder: (context) => TextButton(
                      onPressed: () {
                        switch (option.$1) {
                          case 'provider':
                            showAgentProviderTypeSheet(context);
                          case 'memory':
                            showSessionMemoryModeSheet(
                              context: context,
                              enabled: true,
                            );
                          default:
                            showAppModalBottomSheet<void>(
                              context: context,
                              isScrollControlled: true,
                              builder: (_) => InputRequestBottomSheet(
                                request: request,
                                controller: controller,
                                onSubmit: (r, _) async => r,
                              ),
                            );
                        }
                      },
                      child: const Text('打开'),
                    ),
                  ),
                ),
              ),
            ),
          );
          await tester.tap(find.text('打开'));
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);
          if (option.$1 == 'provider') {
            expect(
              find.byKey(const ValueKey('app-modal-sheet-surface')),
              findsNothing,
            );
            expect(
              find.byKey(const ValueKey('agent-provider-type-sheet')),
              findsOneWidget,
            );
            expect(
              find.text(AppText.current('选择 Provider 类型')),
              findsOneWidget,
            );
            return;
          }
          if (option.$1 == 'memory') {
            expect(
              find.byKey(const ValueKey('app-modal-sheet-surface')),
              findsNothing,
            );
            expect(
              find.byKey(const ValueKey('session-memory-menu')),
              findsOneWidget,
            );
            expect(find.text(AppText.current('本会话使用记忆')), findsOneWidget);
            expect(find.text(AppText.current('空间总开关关闭时不生效')), findsOneWidget);
            return;
          }
          final surface = tester.getRect(
            find.byKey(const ValueKey('app-modal-sheet-surface')),
          );
          final handle = tester.getRect(
            find.byKey(const ValueKey('app-bottom-sheet-handle')),
          );
          expect(surface.top, greaterThanOrEqualTo(24));
          expect(handle.top - surface.top, 10);
          final title = option.$1 == 'provider' ? '选择 Provider 类型' : '待回答';
          final titleFinder = find.text(AppText.current(title));
          if (titleFinder.evaluate().isNotEmpty) {
            expect(
              tester.getRect(titleFinder.first).top - handle.bottom,
              greaterThanOrEqualTo(14),
            );
          }
          if (option.$1 == 'question') {
            tester.view.viewInsets = const FakeViewPadding(bottom: 300);
            await tester.pumpAndSettle();
            final buttons = find.byType(FilledButton);
            expect(buttons, findsWidgets);
            expect(tester.getRect(buttons.last).bottom, lessThanOrEqualTo(544));
            expect(tester.takeException(), isNull);
          }
          await captureSettingsReview(
            tester,
            captureKey,
            'sheet-${option.$1}-${option.$2}-${option.$3}-${option.$4}',
          );
        } finally {
          debugDisableShadows = previousShadows;
          controller.dispose();
        }
      },
    );
  }
}
