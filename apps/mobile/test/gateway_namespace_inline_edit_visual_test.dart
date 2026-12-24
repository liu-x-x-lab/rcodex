import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'support/namespace_management_fixture.dart';
import 'support/settings_review.dart';

void main() {
  const channel = MethodChannel('rcodex/widget');
  setUpAll(loadSettingsReviewFonts);
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (_) async => true);
  });
  tearDown(() {
    AppText.setLocalePreset(AppLocalePreset.system);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  for (final theme in ['warmPaper', 'light', 'dark']) {
    for (final width in [320.0, 390.0]) {
      for (final scale in [1.0, 2.0]) {
        final english = scale == 2;
        final keyboardInset = scale == 2 ? 280.0 : 0.0;
        final name = '$theme-${width.toInt()}-${scale.toInt()}';
        testWidgets('空间卡片编辑布局 $name', (tester) async {
          tester.view.devicePixelRatio = 1;
          tester.view.physicalSize = Size(width, 844);
          addTearDown(tester.view.resetDevicePixelRatio);
          addTearDown(tester.view.resetPhysicalSize);
          AppText.setLocalePreset(
            english ? AppLocalePreset.en : AppLocalePreset.zh,
          );
          final fixture = await NamespaceManagementFixture.create();
          final captureKey = GlobalKey();
          await fixture.mount(
            tester,
            scale: scale,
            keyboardInset: keyboardInset,
            captureKey: captureKey,
            theme: switch (theme) {
              'warmPaper' => AppThemeFactory.warmPaper(),
              'dark' => AppThemeFactory.developerDark(),
              _ => AppThemeFactory.professionalLight(),
            },
          );
          await toggleNamespace(tester, fixture.second);
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);
          await captureSettingsReview(tester, captureKey, '$name-fields');

          final save = namespaceAction(fixture.second, english ? 'Save' : '保存');
          await tester.ensureVisible(save);
          await tester.pumpAndSettle();
          expect(save.hitTestable(), findsOneWidget);
          expect(tester.getBottomRight(save).dy, lessThan(844 - keyboardInset));
          expect(tester.takeException(), isNull);
          await captureSettingsReview(tester, captureKey, '$name-actions');

          final remove = namespaceAction(
            fixture.second,
            english ? 'Delete space' : '删除空间',
          );
          await tester.ensureVisible(remove);
          await tester.pumpAndSettle();
          expect(remove.hitTestable(), findsOneWidget);
          expect(tester.takeException(), isNull);
          expect(fixture.changes, isEmpty);
          expect(find.text('更新 Gateway'), findsNothing);
        });
      }
    }
  }
}
