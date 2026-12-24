import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_ask_user_card.dart';

void main() {
  testWidgets('同内容重建保留选择，同长度换项后旧回执不能清除新选择', (tester) async {
    final ack = Completer<bool>();
    final options = ['方案甲', '方案乙'];
    Future<void> render(List<String> values) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: BotGroupAskUserCard(
                question: '如何处理？',
                options: values,
                resolved: false,
                onConfirmReply: (_) => ack.future,
                onPrefillReply: (_) {},
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    Future<void> tap(String key) async {
      final target = find.byKey(ValueKey('botgroup-ask-$key'));
      await tester.ensureVisible(target);
      await tester.tap(target);
      if (key == "inline-send-btn") {
        await tester.pump(); // 保持提交中，等待下一次换项。
      } else {
        await tester.pumpAndSettle();
      }
    }

    final actions = find.byKey(const ValueKey('botgroup-ask-inline-actions'));
    await render([...options]);
    await tap('option-1');
    await render(options);
    expect(actions, findsOneWidget);
    await tap('inline-send-btn');
    options[0] = '方案丙';
    await render(options);
    expect(actions, findsNothing);
    await tap('option-2');
    ack.complete(true);
    await tester.pumpAndSettle();
    expect(actions, findsOneWidget);
    await tap('custom-option-btn');
    final input = find.byKey(const ValueKey('botgroup-ask-custom-input'));
    await tester.enterText(input, '自定义草稿');
    await render(['方案甲', '方案乙']);
    expect(tester.widget<TextField>(input).controller!.text, '自定义草稿');
  });
}
