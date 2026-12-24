import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_floating_app_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/app_floating_scaffold.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';

void main() {
  for (final theme in [
    AppThemeFactory.warmPaper(),
    AppThemeFactory.warmCharcoal(),
  ]) {
    testWidgets('320dp ${theme.brightness} 顶栏实底、保存热区及短渐隐', (tester) async {
      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: Scaffold(
            appBar: AppFloatingAppBar(
              leading: const BackButton(),
              title: const Text('模型服务名称非常非常长的配置'),
              actions: [
                FilledButton(onPressed: () {}, child: const Text('保存')),
              ],
            ),
          ),
        ),
      );
      expect(tester.widget<AppBar>(find.byType(AppBar)).backgroundColor!.a, 1);
      expect(
        tester.getSize(find.byType(FilledButton)).height,
        greaterThanOrEqualTo(44),
      );
      expect(
        tester
            .getSize(find.byKey(const ValueKey('app-floating-app-bar-fade')))
            .height,
        10,
      );
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('首屏内容避让状态栏，滚动后经过固定导航下方', (tester) async {
    tester.view.physicalSize = const Size(390, 800);
    tester.view.devicePixelRatio = 1;
    tester.view.padding = const FakeViewPadding(top: 24);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPadding);
    var tapped = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: AppFloatingScaffold(
          scrollBodyBehindAppBar: true,
          appBar: const AppFloatingAppBar(title: Text('设置')),
          body: SettingsPageBody(
            children: List.generate(
              30,
              (index) => SettingsActionRow(
                icon: Icons.tune_rounded,
                title: '设置项 $index',
                onTap: () => tapped++,
              ),
            ),
          ),
        ),
      ),
    );
    final barRect = tester.getRect(find.byType(AppBar));
    final firstRect = tester.getRect(find.text('设置项 0'));
    expect(firstRect.top, greaterThan(barRect.bottom));
    await tester.tap(find.text('设置项 0'));
    expect(tapped, 1);
    await tester.drag(find.byType(Scrollable), const Offset(0, -120));
    await tester.pump();
    expect(tester.getRect(find.byType(AppBar)), barRect);
    expect(tester.getRect(find.text('设置项 0')).top, lessThan(barRect.bottom));
    final target = find.text('设置项 12');
    await tester.ensureVisible(target);
    await tester.pump();
    expect(tester.getTopLeft(target).dy, greaterThanOrEqualTo(barRect.bottom));
    expect(tester.takeException(), isNull);
  });

  testWidgets('返回按钮保留未保存页面的 PopScope 拦截', (tester) async {
    final navigator = GlobalKey<NavigatorState>();
    var intercepted = 0;
    await tester.pumpWidget(
      MaterialApp(navigatorKey: navigator, home: const Scaffold()),
    );
    navigator.currentState!.push<void>(
      MaterialPageRoute(
        builder: (_) => PopScope(
          canPop: false,
          onPopInvokedWithResult: (didPop, _) {
            if (!didPop) intercepted++;
          },
          child: const AppFloatingScaffold(
            appBar: AppFloatingAppBar(title: Text('编辑 Provider')),
            body: Text('编辑内容'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byType(BackButton));
    await tester.pumpAndSettle();
    expect(intercepted, 1);
    expect(find.text('编辑内容'), findsOneWidget);
  });

  for (final dark in [false, true]) {
    testWidgets('窄屏大字号长标题和操作仍可用 ${dark ? '深色' : '浅色'}', (tester) async {
      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      var refreshed = 0;
      await tester.pumpWidget(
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
          home: AppFloatingScaffold(
            appBar: AppFloatingAppBar(
              title: const Text('一个很长的 Provider 配置页面标题'),
              leading: BackButton(onPressed: () {}),
              actions: [
                IconButton(
                  onPressed: () => refreshed++,
                  tooltip: '刷新',
                  icon: const Icon(Icons.refresh),
                ),
                IconButton(
                  onPressed: () {},
                  tooltip: '更多',
                  icon: const Icon(Icons.more_vert),
                ),
              ],
            ),
            body: const Text('内容'),
          ),
        ),
      );
      expect(tester.getSize(find.byType(BackButton)), const Size(48, 48));
      await tester.tap(find.byTooltip('刷新'));
      expect(refreshed, 1);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('固定筛选区域不重复增加顶部安全高度', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: AppFloatingScaffold(
          appBar: AppFloatingAppBar(title: Text('扩展')),
          body: Column(
            children: [
              Text('来源选择'),
              Expanded(child: SizedBox()),
            ],
          ),
        ),
      ),
    );
    expect(
      tester.getTopLeft(find.text('来源选择')).dy,
      tester.getBottomLeft(find.byType(AppBar)).dy,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('嵌套 Provider 列表不再重复继承导航留白', (tester) async {
    const header = ValueKey('notice');
    const item = ValueKey('provider');
    await tester.pumpWidget(
      MaterialApp(
        home: AppFloatingScaffold(
          scrollBodyBehindAppBar: true,
          appBar: const AppFloatingAppBar(title: Text('Provider')),
          body: SettingsPageBody(
            children: [
              const SizedBox(key: header, height: 20),
              const SizedBox(height: 8),
              ListView(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                children: const [SizedBox(key: item, height: 40)],
              ),
            ],
          ),
        ),
      ),
    );
    expect(
      tester.getTopLeft(find.byKey(item)).dy -
          tester.getBottomLeft(find.byKey(header)).dy,
      closeTo(8, 0.01),
    );
  });

  testWidgets('键盘占用小屏高度时表单定位仍避开顶部导航', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    tester.view.padding = const FakeViewPadding(top: 24);
    tester.view.viewInsets = const FakeViewPadding(bottom: 300);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPadding);
    addTearDown(tester.view.resetViewInsets);
    final field = const ValueKey('last-field');
    await tester.pumpWidget(
      MaterialApp(
        home: AppFloatingScaffold(
          scrollBodyBehindAppBar: true,
          appBar: const AppFloatingAppBar(title: Text('编辑 Provider')),
          body: SettingsPageBody(
            children: [
              for (var index = 0; index < 6; index++)
                const SizedBox(height: 48),
              TextField(
                key: field,
                decoration: const InputDecoration(labelText: '模型'),
              ),
            ],
          ),
        ),
      ),
    );
    await tester.scrollUntilVisible(
      find.byKey(field),
      80,
      scrollable: find.byType(Scrollable),
    );
    await tester.pump();
    final rect = tester.getRect(find.byKey(field));
    expect(
      rect.top,
      greaterThanOrEqualTo(tester.getBottomLeft(find.byType(AppBar)).dy),
    );
    expect(rect.bottom, lessThanOrEqualTo(340));
    expect(tester.takeException(), isNull);
  });
}
