import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/widgets/app_anchored_menu.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_namespace_quick_switch.dart';

final _spaces = List.generate(
  20,
  (index) => GatewayNamespace(
    id: 'space-$index',
    name: '空间 $index 的完整名称',
    config: AuthConfig(
      baseUrl: 'https://example.com/$index',
      username: 'test',
      token: 'test',
    ),
  ),
);
final _anchor = find.byKey(const ValueKey('gateway-namespace-quick-switch'));
final _menu = find.byKey(const ValueKey('gateway-namespace-quick-switch-menu'));

void main() {
  testWidgets('空间浮层贴入口下方并内部滚动，点击外部只关闭浮层', (tester) async {
    final harness = await _open(tester);
    final anchor = tester.getRect(_anchor);
    final menu = tester.getRect(_menu);
    expect(menu.top, closeTo(anchor.bottom + 6, 0.1));
    expect(menu.left, closeTo(anchor.left, 0.1));
    expect(menu.width, closeTo(236, 0.1));
    expect(menu.height, lessThanOrEqualTo(360));
    await tester.scrollUntilVisible(
      find.text('空间 19 的完整名称'),
      150,
      scrollable: find.descendant(of: _menu, matching: find.byType(Scrollable)),
    );
    expect(find.text('空间 19 的完整名称').hitTestable(), findsOneWidget);
    await tester.tapAt(const Offset(370, 700));
    await tester.pumpAndSettle();
    expect(_menu, findsNothing);
    expect(find.text('空间页面'), findsOneWidget);
    expect(harness.selected, isNull);
    expect(tester.takeException(), isNull);
  });

  testWidgets('底部入口向上展开，窄屏大字限制在安全区域', (tester) async {
    await _open(tester, size: const Size(320, 640), top: 520, scale: 2);
    final anchor = tester.getRect(_anchor);
    final menu = tester.getRect(_menu);
    expect(menu.bottom, closeTo(anchor.top - 6, 0.1));
    expect(menu.width, closeTo(236, 0.1));
    expect(menu.left, greaterThanOrEqualTo(12));
    expect(menu.right, lessThanOrEqualTo(308));
    expect(menu.top, greaterThanOrEqualTo(36));
    expect(tester.takeException(), isNull);
  });

  testWidgets('系统返回关闭浮层，激活的迟到结果不退出空间页面', (tester) async {
    final activation = Completer<GatewayNamespace>();
    final harness = await _open(tester, activate: (_) => activation.future);
    await tester.tap(find.text('空间 1 的完整名称'));
    await tester.pump();
    await tester.binding.handlePopRoute();
    await tester.pump(); // 动画尚未结束，检查 isCurrent 守卫。
    activation.complete(_spaces[1]);
    await tester.pumpAndSettle();
    expect(_menu, findsNothing);
    expect(find.text('空间页面'), findsOneWidget);
    expect(harness.selected, isNull);
    expect(harness.navigator.currentState!.canPop(), isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('激活期间关闭后的迟到失败不再显示错误提示', (tester) async {
    final activation = Completer<GatewayNamespace>();
    final harness = await _open(tester, activate: (_) => activation.future);
    await tester.tap(find.text('空间 1 的完整名称'));
    await tester.pump();
    await tester.tapAt(const Offset(370, 700));
    await tester.pump();
    activation.completeError(StateError('late failure'));
    await tester.pumpAndSettle();
    expect(harness.failures, 0);
    expect(find.text('空间页面'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('极窄屏空间浮层自动钳制在安全区且无 minWidth 保持等宽兼容', (tester) async {
    await _open(tester, size: const Size(240, 640));
    final menu = tester.getRect(_menu);
    expect(menu.width, closeTo(216, 0.1));
    expect(menu.left, greaterThanOrEqualTo(12));
    expect(menu.right, lessThanOrEqualTo(228));
    expect(tester.takeException(), isNull);

    await tester.tapAt(const Offset(5, 5));
    await tester.pumpAndSettle();

    // 未传 minWidth 时 showAppAnchoredMenu 保持与锚点等宽的向后兼容行为
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Align(
            alignment: Alignment.topLeft,
            child: SizedBox(
              width: 140,
              height: 40,
              child: Builder(
                builder: (context) => TextButton(
                  key: const ValueKey('plain-anchor'),
                  onPressed: () => showAppAnchoredMenu<void>(
                    context: context,
                    menuKey: const ValueKey('plain-menu'),
                    builder: (_) => const SizedBox(height: 60),
                  ),
                  child: const Text('触发'),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('plain-anchor')));
    await tester.pumpAndSettle();
    expect(
      tester.getRect(find.byKey(const ValueKey('plain-menu'))).width,
      closeTo(140, 0.1),
    );
  });
}

class _Harness {
  final navigator = GlobalKey<NavigatorState>();
  GatewayNamespace? selected;
  var failures = 0;
}

Future<_Harness> _open(
  WidgetTester tester, {
  Size size = const Size(390, 800),
  double top = 100,
  double scale = 1,
  GatewayNamespaceActivator? activate,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  tester.view.padding = const FakeViewPadding(top: 24, bottom: 16);
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.view.resetPadding);
  final harness = _Harness();
  await tester.pumpWidget(
    MaterialApp(
      navigatorKey: harness.navigator,
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(scale)),
        child: child!,
      ),
      home: const Scaffold(body: Text('首页')),
    ),
  );
  unawaited(
    harness.navigator.currentState!.push(
      MaterialPageRoute<void>(
        builder: (_) => Scaffold(
          body: Stack(
            fit: StackFit.expand,
            children: [
              const Text('空间页面'),
              Positioned(
                top: top,
                left: 20,
                width: 150,
                child: GatewayNamespaceQuickSwitchButton(
                  namespace: _spaces.first,
                  enabled: true,
                  onPressed: (context) async {
                    harness.selected =
                        await showGatewayNamespaceQuickSwitchMenu(
                          context: context,
                          currentNamespace: _spaces.first,
                          namespaces: _spaces,
                          onActivate:
                              activate ??
                              (id) async =>
                                  _spaces.firstWhere((space) => space.id == id),
                          onActivationFailed: () => harness.failures++,
                        );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  await tester.tap(_anchor);
  await tester.pumpAndSettle();
  return harness;
}
