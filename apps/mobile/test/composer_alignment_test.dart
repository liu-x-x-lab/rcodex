import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_density_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/app_text_scale.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_composer_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/session_input_bar.dart';

void main() {
  for (final group in [true, false]) {
    testWidgets('底栏单行居中 group=$group', (tester) async {
      final c = TextEditingController();
      addTearDown(c.dispose);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      for (final w in [320.0, 360.0, 393.0]) {
        tester.view.physicalSize = Size(w, 800);
        for (final density in AppDisplayDensity.values) {
          for (final scale in [.85, .92, 1.0, 1.12, 1.24]) {
            tester.binding.focusManager.primaryFocus?.unfocus();
            c.clear();
            await tester.pumpWidget(
              MaterialApp(
                theme: AppDensityTokens(
                  density,
                ).apply(AppThemeFactory.warmPaper()),
                builder: (context, child) =>
                    AppTextScale.apply(MediaQuery.of(context), scale, child!),
                home: Scaffold(
                  body: Center(
                    child: group
                        ? BotGroupComposerBar(
                            controller: c,
                            members: const [],
                            hintText: '输入',
                            submitting: false,
                            onSubmit: () {},
                          )
                        : SessionInputBar(
                            controller: c,
                            enabled: true,
                            submitting: false,
                            actionLabel: '发送',
                            onSubmit: () {},
                          ),
                  ),
                ),
              ),
            );
            await tester.pumpAndSettle();
            final field = find.byType(TextField);
            final surface = find.byKey(
              ValueKey(
                group ? 'botgroup-composer-surface' : 'session-input-surface',
              ),
            );
            final hint = find.text(
              tester.widget<TextField>(field).decoration!.hintText!,
            );
            final offset =
                tester.getCenter(hint).dy - tester.getCenter(surface).dy;
            await tester.enterText(field, '你好');
            await tester.pumpAndSettle();
            final editable = tester
                .state<EditableTextState>(find.byType(EditableText))
                .renderEditable;
            final caret = editable.getLocalRectForCaret(
              const TextPosition(offset: 1),
            );
            final center = tester.getCenter(surface).dy;
            final diff = editable.localToGlobal(caret.center).dy - center;
            final reason = 'width=$w density=$density scale=$scale';
            expect(offset, closeTo(0, 0.6), reason: reason);
            expect(diff, closeTo(0, 0.6), reason: reason);
            expect(
              tester.getCenter(find.byType(EditableText)).dy,
              closeTo(center, 0.6),
              reason: reason,
            );
            final height = tester.getSize(surface).height;
            expect(height, greaterThanOrEqualTo(44));
            await tester.enterText(field, '第一行\n第二行\n第三行');
            await tester.pumpAndSettle();
            expect(tester.getSize(surface).height, greaterThan(height));
            expect(tester.takeException(), isNull);
          }
        }
      }
    });
  }
}
