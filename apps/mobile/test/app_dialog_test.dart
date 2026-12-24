import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';

void main() {
  for (final dark in [false, true]) {
    testWidgets('确认弹窗${dark ? '深色' : '浅色'}紧凑标题与危险操作结果', (tester) async {
      bool? result;
      await tester.pumpWidget(
        MaterialApp(
          theme: dark
              ? AppThemeFactory.developerDark()
              : AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () async {
                  result = await showSettingsConfirmDialog(
                    context: context,
                    title: '删除 Provider',
                    message: '删除后需要重新配置连接。',
                    confirmLabel: '确认删除',
                    destructive: true,
                  );
                },
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('打开'));
      await tester.pumpAndSettle();
      final title = tester.getRect(find.text('删除 Provider'));
      final icon = tester.getRect(find.byIcon(Icons.warning_amber_rounded));
      expect((title.center.dy - icon.center.dy).abs(), lessThan(4));
      expect(
        tester.getRect(find.widgetWithText(FilledButton, '确认删除')).height,
        greaterThanOrEqualTo(48),
      );
      await tester.tap(find.text('取消'));
      await tester.pumpAndSettle();
      expect(result, isFalse);
      await tester.tap(find.text('打开'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('确认删除'));
      await tester.pumpAndSettle();
      expect(result, isTrue);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('320dp 双倍字号长正文与键盘下确认按钮始终可操作', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    tester.view.viewInsets = const FakeViewPadding(bottom: 240);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetViewInsets);
    bool? result;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(2)),
          child: child!,
        ),
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                result = await showSettingsConfirmDialog(
                  context: context,
                  title: '确认移除当前模型配置',
                  message: List.filled(25, '移除后，你仍可重新添加模型。').join('\n'),
                  confirmLabel: '确认移除',
                );
              },
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    final confirm = tester.getRect(find.widgetWithText(FilledButton, '确认移除'));
    expect(confirm.bottom, lessThanOrEqualTo(400));
    expect(confirm.left, greaterThanOrEqualTo(0));
    await tester.tap(find.text('确认移除'));
    await tester.pumpAndSettle();
    expect(result, isTrue);
  });
}
