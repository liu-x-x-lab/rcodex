import 'package:flutter/material.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_version_section.dart';

import 'support/gateway_update_test_api.dart';
import 'support/settings_review.dart';
import 'support/version_upgrade_fixture.dart';

void main() {
  setUpAll(loadSettingsReviewFonts);
  setUp(
    () => PackageInfo.setMockInitialValues(
      appName: 'rCodex',
      packageName: 'test',
      version: '1.5.1',
      buildNumber: '612211234',
      buildSignature: '',
    ),
  );
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.system));
  for (final width in [320.0, 390.0]) {
    for (final dark in [false, true]) {
      for (final english in [false, true]) {
        testWidgets(
          '版本页 ${width.toInt()}dp ${dark ? 'dark' : 'light'} ${english ? 'en' : 'zh'} 双倍字号',
          (tester) async {
            tester.view.physicalSize = Size(width, 844);
            tester.view.devicePixelRatio = 1;
            addTearDown(tester.view.resetPhysicalSize);
            addTearDown(tester.view.resetDevicePixelRatio);
            AppText.setLocalePreset(
              english ? AppLocalePreset.en : AppLocalePreset.zh,
            );
            final api = VersionTestApi()
              ..value = updateStatus('idle', supported: false);
            final captureKey = GlobalKey();
            await mountVersionPage(
              tester,
              api,
              scale: 2,
              dark: dark,
              captureKey: captureKey,
            );
            await tester.pumpAndSettle();
            expect(find.byType(GatewayVersionSection), findsNothing);
            final name = 'about-${width.toInt()}-$dark-$english';
            await captureSettingsReview(tester, captureKey, '$name-brand');
            for (final label in ['更新日志', '用户协议']) {
              final target = find.text(AppText.current(label));
              await tester.scrollUntilVisible(
                target,
                200,
                scrollable: find.byType(Scrollable).first,
              );
              await tester.pumpAndSettle();
              expect(target.hitTestable(), findsOneWidget);
            }
            await captureSettingsReview(tester, captureKey, '$name-links');
            expect(api.calls, isEmpty);
            expect(tester.takeException(), isNull);
          },
        );
      }
    }
  }
}
