import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_floating_app_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/app_floating_bottom_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/app_floating_scaffold.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_floating_header.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_action_bar.dart';

void main() {
  testWidgets('没有导航的登录入口仍保留内容安全区', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    tester.view.padding = const FakeViewPadding(top: 24, bottom: 20);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPadding);
    const body = ValueKey('login-body');
    await tester.pumpWidget(
      const MaterialApp(
        home: AppFloatingScaffold(
          body: SafeArea(child: SizedBox.expand(key: body)),
        ),
      ),
    );
    expect(tester.getTopLeft(find.byKey(body)).dy, 24);
    expect(tester.getBottomLeft(find.byKey(body)).dy, 620);
    expect(tester.takeException(), isNull);
  });

  testWidgets('目录确认操作在键盘和系统安全区上方仍可点击', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    tester.view.padding = const FakeViewPadding(top: 24, bottom: 20);
    tester.view.viewInsets = const FakeViewPadding(bottom: 260);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPadding);
    addTearDown(tester.view.resetViewInsets);
    var confirmed = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: AppFloatingScaffold(
          appBar: const AppFloatingAppBar(title: Text('选择工作区目录')),
          bottomNavigationBar: AppFloatingBottomBar(
            child: FilledButton(
              key: const ValueKey('confirm'),
              onPressed: () => confirmed++,
              child: const Text('使用当前目录'),
            ),
          ),
          body: ListView(children: const [TextField()]),
        ),
      ),
    );
    final confirm = find.byKey(const ValueKey('confirm'));
    final rect = tester.getRect(confirm);
    expect(rect.bottom, lessThanOrEqualTo(380));
    expect(rect.top, greaterThan(tester.getBottomLeft(find.byType(AppBar)).dy));
    await tester.tap(confirm);
    expect(confirmed, 1);
    expect(tester.takeException(), isNull);
  });

  for (final dark in [false, true]) {
    testWidgets('窄侧栏大字号的导入和设置图标可用 ${dark ? '深色' : '浅色'}', (tester) async {
      var imported = 0;
      var settingsOpened = 0;
      Future<void> pump({required bool importing}) => tester.pumpWidget(
        MaterialApp(
          theme: dark
              ? AppThemeFactory.developerDark()
              : AppThemeFactory.warmPaper(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: const TextScaler.linear(2)),
            child: child!,
          ),
          home: Scaffold(
            body: Align(
              alignment: Alignment.topLeft,
              child: SizedBox(
                width: 280,
                child: Column(
                  children: [
                    const SessionDrawerFloatingHeader(
                      brand: Icon(Icons.code_rounded),
                      status: '已连接 · 正在使用局域网连接',
                    ),
                    const Spacer(),
                    SessionDrawerActionBar(
                      onCreate: () {},
                      importing: importing,
                      onImport: () => imported++,
                      onSettings: () => settingsOpened++,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      await pump(importing: false);
      final importButton = find.byTooltip('导入已有会话');
      final settingsButton = find.byTooltip('设置');
      expect(tester.getSize(importButton), const Size.square(48));
      expect(tester.getSize(settingsButton), const Size.square(48));
      expect(
        tester.getRect(importButton).right,
        lessThanOrEqualTo(tester.getRect(settingsButton).left),
      );
      expect(find.text('导入已有会话'), findsNothing);
      expect(find.text('设置'), findsNothing);
      expect(
        tester.getRect(importButton).top,
        greaterThan(
          tester.getRect(find.byType(SessionDrawerFloatingHeader)).bottom,
        ),
      );
      await tester.tap(importButton);
      await tester.tap(settingsButton);
      expect(imported, 1);
      expect(settingsOpened, 1);
      expect(find.text('已连接 · 正在使用局域网连接'), findsOneWidget);
      expect(tester.takeException(), isNull);

      await pump(importing: true);
      await tester.tap(importButton);
      await tester.tap(settingsButton);
      expect(imported, 1);
      expect(settingsOpened, 2);
      expect(tester.takeException(), isNull);
    });
  }
}
