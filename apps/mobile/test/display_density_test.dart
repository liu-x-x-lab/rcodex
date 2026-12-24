import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/settings/ui/font_settings.dart';
import 'package:remote_vibecoding_mobile/services/app_appearance_settings_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_density_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_text_scale.dart';

void main() {
  for (final width in [320.0, 360.0, 393.0]) {
    testWidgets('字体与显示 $width dp 预览与触控', (tester) async {
      tester.view.physicalSize = Size(width, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: FontSettings(
            initial: AppTextScalePreset.standard,
            density: AppDisplayDensity.compact,
            follow: true,
            save: (_, _, _) async {},
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        tester.getSize(find.text('小').hitTestable()).width,
        greaterThan(0),
      );
      for (final button in find.byType(TextButton).evaluate()) {
        final size = tester.getSize(find.byWidget(button.widget));
        expect(size.shortestSide, greaterThanOrEqualTo(44));
      }
      await tester.tap(find.text('紧凑').last);
      await tester.pumpAndSettle();
      expect(
        AppTextScale.bodyOf(
          tester.element(find.text('帮我看看这个接口为什么超时')),
        ).scale(1),
        .8,
      );
      await tester.tap(find.text('标准').first);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    });
  }
}
