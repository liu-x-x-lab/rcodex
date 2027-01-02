import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/gateway/desktop_gateway.dart';
import 'package:rcodex_desktop/platform/desktop_tray.dart';
import 'package:rcodex_desktop/platform/desktop_window.dart';
import 'package:rcodex_desktop/shell/desktop_quota_status_bar.dart';
import 'package:rcodex_desktop/shell/desktop_shell.dart';
import 'package:rcodex_desktop/shell/desktop_shell_nav.dart';
import 'package:rcodex_desktop/views/desktop_system.dart';
import 'package:rcodex_desktop/views/desktop_view_parts.dart';
import 'package:rcodex_desktop_host/rcodex_desktop_host.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  test('restores bounds only on a display with meaningful overlap', () {
    const display = Rect.fromLTWH(0, 0, 1440, 900);
    expect(
      restoreWindowBounds(const Rect.fromLTWH(200, 100, 900, 700), [display]),
      const Rect.fromLTWH(200, 100, 900, 700),
    );
    expect(
      restoreWindowBounds(const Rect.fromLTWH(-1200, 100, 600, 500), [display]),
      isNull,
    );
  });

  testWidgets('tokens and controls keep desktop density and no splash', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.dark),
        home: Builder(
          builder: (context) {
            final tokens = RcodexDesktopTokens.of(context);
            return Column(
              children: [
                Text(tokens.canvas.toARGB32().toRadixString(16)),
                DesktopButton(onPressed: () {}, child: const Text('测试按钮')),
                const DesktopBadge('2', tone: DesktopTone.warning),
              ],
            );
          },
        ),
      ),
    );
    expect(find.text('测试按钮'), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
    expect(
      RcodexDesktopTokens.of(tester.element(find.text('测试按钮'))).canvas,
      const Color(0xFF111113),
    );
    expect(
      Theme.of(tester.element(find.text('测试按钮'))).splashFactory,
      NoSplash.splashFactory,
    );
  });

  test('worker states map to desktop semantic tones', () {
    final failed = DesktopWorkerState(
      const GatewayWorkerSnapshot(GatewayWorkerStatus.failed),
    );
    expect(failed.phase, DesktopWorkerPhase.crashed);
    expect(failed.tone, DesktopTone.danger);
    final stopped = DesktopWorkerState(
      const GatewayWorkerSnapshot(GatewayWorkerStatus.stopped),
    );
    expect(stopped.startStopLabel, '激活本机工作区');

    final connected = DesktopWorkerState(
      GatewayWorkerSnapshot(
        GatewayWorkerStatus.running,
        mode: GatewayWorkerMode.managed,
        address: Uri(scheme: 'http', host: '127.0.0.1', port: 8787),
      ),
    );
    expect(desktopTrayPhase(connected, 0), DesktopWorkerPhase.healthy);
    expect(desktopTrayPhase(connected, 2), DesktopWorkerPhase.attention);
    expect(
      DesktopWorkerState(
        const GatewayWorkerSnapshot(
          GatewayWorkerStatus.failed,
          mode: GatewayWorkerMode.managed,
        ),
      ).tone,
      DesktopTone.danger,
    );
    expect(desktopTrayApprovalLabel(2), '处理 2 项待审批…');
  });

  test('菜单同步失败时已安装图标仍保持托盘可用', () async {
    final channel = const MethodChannel('tray_manager');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          if (call.method == 'setContextMenu') {
            throw PlatformException(code: 'menu_sync_failed');
          }
          return true;
        });
    final tray = DesktopTray((_) {});
    final worker = DesktopWorkerState(
      GatewayWorkerSnapshot(
        GatewayWorkerStatus.running,
        mode: GatewayWorkerMode.managed,
        address: Uri(scheme: 'http', host: '127.0.0.1', port: 8787),
      ),
    );

    try {
      await tray.initialize();
      expect(tray.available, isFalse);
      await tray.update(
        worker,
        busy: false,
        approvals: 0,
        keep: true,
        autoStart: false,
      );
      expect(tray.available, isTrue);
    } finally {
      await tray.dispose();
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
    }
  });

  test('desktopSharedApi 直接复用 DesktopData.api 实例', () {
    final data = DesktopData(
      const AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'tester',
        token: 'token',
      ),
    );
    expect(identical(desktopSharedApi(data), data.api), isTrue);
  });

  Future<void> pumpShell(WidgetTester tester, Size size) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final worker = DesktopWorkerState(
      const GatewayWorkerSnapshot(GatewayWorkerStatus.stopped),
    );
    final actions = (
      startStop: () {},
      restart: () {},
      attach: () {},
      log: () {},
      copy: () {},
      console: () {},
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: DesktopShell(
          data: null,
          worker: worker,
          busy: false,
          history: const [],
          actions: actions,
          closeWindow: () {},
          quit: () {},
          theme: ThemeMode.light,
          onTheme: (_) {},
          onApprovalsChanged: (_) {},
        ),
      ),
    );
    await tester.pump();
  }

  testWidgets('DesktopShell 主导航整体滚动，快捷入口吸底，状态栏跨越整窗', (tester) async {
    await pumpShell(tester, const Size(1024, 680));
    final rail = find.byType(DesktopShellNavigation);
    final bar = find.byType(DesktopQuotaStatusBar);
    final launch = find.descendant(of: rail, matching: find.text('发起需求'));
    final needs = find.descendant(of: rail, matching: find.text('待我处理'));
    final jump = find.text('快速跳转');
    final prefs = find.byTooltip('外观偏好');
    final jumpRect = tester.getRect(jump);
    final prefsRect = tester.getRect(prefs);
    final launchY = tester.getTopLeft(launch).dy;
    final needsY = tester.getTopLeft(needs).dy;
    final groupY = tester.getTopLeft(find.text('工作区')).dy;

    Future<void> scrollOver(Finder target) async {
      await tester.sendEventToBinding(
        PointerScrollEvent(
          position: tester.getCenter(target),
          scrollDelta: const Offset(0, 320),
        ),
      );
      await tester.pumpAndSettle();
    }

    await scrollOver(jump);
    expect(tester.getTopLeft(launch).dy, launchY);
    await scrollOver(launch);
    final delta = groupY - tester.getTopLeft(find.text('工作区')).dy;
    expect(delta, greaterThan(0));
    expect(tester.getTopLeft(launch).dy, launchY - delta);
    expect(tester.getTopLeft(needs).dy, needsY - delta);
    expect(
      find.byKey(const ValueKey('nav-system')).hitTestable(),
      findsOneWidget,
    );
    expect(tester.getRect(jump), jumpRect);
    expect(tester.getRect(prefs), prefsRect);
    expect(tester.getRect(bar), const Rect.fromLTWH(0, 652, 1024, 28));
    expect(tester.getRect(rail).bottom, tester.getRect(bar).top);

    await tester.drag(
      find.byKey(const ValueKey('nav-system')),
      const Offset(0, 320),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('收起侧边栏'));
    await tester.pumpAndSettle();
    expect(tester.getSize(rail).width, 64);
    final toggle = find.byTooltip('展开侧边栏');
    final toggleRect = tester.getRect(toggle);
    await tester.drag(find.byTooltip('发起需求'), const Offset(0, -320));
    await tester.pumpAndSettle();
    expect(tester.getRect(toggle), toggleRect);
    expect(
      find.byKey(const ValueKey('nav-system')).hitTestable(),
      findsOneWidget,
    );
    expect(tester.getRect(bar), const Rect.fromLTWH(0, 652, 1024, 28));
    expect(tester.getRect(rail).bottom, tester.getRect(bar).top);
    expect(tester.takeException(), isNull);
  });

  testWidgets('关闭底部额度栏时侧栏同步延伸到底，恢复后重新预留 28px', (tester) async {
    await pumpShell(tester, const Size(1440, 900));
    final rail = find.byType(DesktopShellNavigation);
    final bar = find.byType(DesktopQuotaStatusBar);
    final jump = find.text('快速跳转');
    final jumpRect = tester.getRect(jump);
    expect(tester.getRect(bar), const Rect.fromLTWH(0, 872, 1440, 28));
    expect(tester.getRect(rail).bottom, 872);

    await tester.tap(find.byTooltip('外观偏好'));
    await tester.pumpAndSettle();
    final toggle = find.descendant(
      of: find
          .ancestor(of: find.text('底部额度栏'), matching: find.byType(Row))
          .first,
      matching: find.byType(DesktopSwitch),
    );
    await tester.tap(toggle);
    await tester.pumpAndSettle();
    expect(tester.getSize(bar).height, 0);
    expect(tester.getRect(rail).bottom, 900);
    expect(tester.getRect(jump), jumpRect.shift(const Offset(0, 28)));

    await tester.tap(toggle);
    await tester.pumpAndSettle();
    expect(tester.getRect(bar), const Rect.fromLTWH(0, 872, 1440, 28));
    expect(tester.getRect(jump), jumpRect);
    expect(tester.takeException(), isNull);
  });

  testWidgets('DesktopShell 保持 Console 3 分组导航与吸底 4 项入口', (tester) async {
    await pumpShell(tester, const Size(1280, 800));
    expect(find.text('工作区'), findsOneWidget);
    expect(find.text('能力配置'), findsOneWidget);
    expect(find.text('监控与管理'), findsOneWidget);
    expect(find.text('定时任务'), findsOneWidget);
    expect(find.text('记忆'), findsOneWidget);
    expect(find.text('模型服务'), findsOneWidget);
    expect(find.text('用量'), findsOneWidget);
    expect(find.text('设置'), findsOneWidget);
    expect(find.text('快速跳转'), findsOneWidget);
    expect(find.byTooltip('状态与额度'), findsOneWidget);
    expect(find.byTooltip('外观偏好'), findsOneWidget);
  });

  testWidgets('DesktopSystem 展示左栏 3 大分组导航并支持切换', (tester) async {
    tester.view.physicalSize = const Size(1280, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final worker = DesktopWorkerState(
      const GatewayWorkerSnapshot(GatewayWorkerStatus.stopped),
    );
    final actions = (
      startStop: () {},
      restart: () {},
      attach: () {},
      log: () {},
      copy: () {},
      console: () {},
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: Scaffold(
          body: DesktopSystem(
            worker: worker,
            data: null,
            busy: false,
            actions: actions,
            theme: ThemeMode.light,
            onTheme: (_) {},
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('偏好设置'), findsOneWidget);
    expect(find.text('能力与策略'), findsOneWidget);
    expect(find.text('连接与运维'), findsOneWidget);
    expect(find.text('运行与资源'), findsWidgets);
    await tester.tap(find.text('连接与终端'));
    await tester.pump();
    expect(find.text('连接已有服务'), findsOneWidget);
  });
}
