import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/theme/app_text_scale.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_bubble.dart';

void main() {
  testWidgets('系统与应用字号相乘，正文和控件分别封顶', (tester) async {
    for (final (system, preset, control, body) in [
      (2.0, 1.0, 1.15, 1.25),
      (1.0, 1.24, 1.15, 1.24 * .93),
      (1.0, 1.12, 1.12 * .93, 1.12 * .93),
      (.5, .92, .80, .80),
    ]) {
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmCharcoal(),
          builder: (context, child) => AppTextScale.apply(
            MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(system)),
            preset,
            child!,
          ),
          home: Scaffold(
            body: Column(
              children: [
                for (final type in ['user', 'assistant'])
                  ChatMessageBubble(
                    message: ChatMessageModel(
                      id: type,
                      type: type,
                      text: type,
                      timestamp: '',
                      isComplete: true,
                    ),
                  ),
                SizedBox(
                  width: 100,
                  child: FilledButton(
                    onPressed: () {},
                    child: const Text('非常长的按钮文案需要保持单行显示'),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
      final label = find.byType(FilledButton);
      expect(MediaQuery.textScalerOf(tester.element(label)).scale(1), control);
      expect(tester.getSize(label).height, inInclusiveRange(44, 48));
      final text = tester.widget<RichText>(
        find.descendant(of: label, matching: find.byType(RichText)).first,
      );
      expect(text.maxLines, 1);
      expect(text.overflow, TextOverflow.ellipsis);
      for (final role in ['user', 'assistant']) {
        final editable = find.byWidgetPredicate(
          (w) => w is EditableText && w.controller.text.trim() == role,
        );
        if (editable.evaluate().isNotEmpty) {
          expect(
            tester
                .state<EditableTextState>(editable.first)
                .renderEditable
                .textScaler
                .scale(1),
            body,
          );
        } else {
          final rendered = find.byWidgetPredicate(
            (w) => w is RichText && w.text.toPlainText().trim() == role,
          );
          expect(
            tester.widget<RichText>(rendered.first).textScaler.scale(1),
            body,
          );
        }
      }
      expect(tester.takeException(), isNull);
    }
  });
}
