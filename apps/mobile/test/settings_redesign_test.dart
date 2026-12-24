import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/diagnostics_screen.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_connection_screen.dart';
import 'package:remote_vibecoding_mobile/screens/settings_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_floating_header.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  tearDown(() {
    ServiceRegistry.connectionPathTracker.reset();
  });

  const config = AuthConfig(
    baseUrl: 'https://gateway.example.com',
    lanBaseUrl: 'http://198.51.100.10:8787',
    username: 'tester',
    token: 'tok-1',
    connectionMode: GatewayConnectionMode.autoLan,
  );
  const namespace = GatewayNamespace(
    id: 'ns-main',
    name: '主开发网关',
    config: config,
  );

  for (final theme in [
    AppThemeFactory.warmPaper(),
    AppThemeFactory.warmCharcoal(),
  ]) {
    testWidgets('账号角标与昵称返回保护 ${theme.brightness}', (tester) async {
      SharedPreferences.setMockInitialValues({});
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: SettingsScreen(
            namespace: namespace,
            namespaceRepository: GatewayNamespaceRepository(),
            storageService: LocalStorageService(),
            onNamespaceChanged: (_) {},
            serviceStatusLabel: '已连接',
            lastRefreshAt: null,
          ),
        ),
      );
      await tester.pumpAndSettle();
      final camera = find.byIcon(Icons.camera_alt_rounded);
      final t = tester.element(camera).appThemeTokens;
      final icon = tester.widget<Icon>(camera);
      expect(icon.color, theme.colorScheme.onPrimary);
      expect(icon.size, 10.5);
      final avatar = find.byKey(const ValueKey('settings-account-avatar-row'));
      final initial = tester.widget<Text>(
        find.descendant(of: avatar, matching: find.byType(Text)).first,
      );
      expect(initial.style?.color, t.onDarkAction);
      final a = icon.color!.computeLuminance() + .05;
      final b = t.primary.computeLuminance() + .05;
      expect(a > b ? a / b : b / a, greaterThanOrEqualTo(4.5));
      await tester.tap(
        find.byKey(const ValueKey('settings-account-nickname-row')),
      );
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('account-display-name-input')),
        '新昵称',
      );
      await tester.pump();
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      await tester.tap(find.text('继续编辑'));
      await tester.pumpAndSettle();
      expect(find.text('新昵称'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(find.text('放弃修改'));
      await tester.pumpAndSettle();
      expect(find.text('新昵称'), findsNothing);
    });
  }
  testWidgets('SettingsScreen 展示紧凑摘要卡、4 大语义分组与独立危险区并移除冗余项', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        home: SettingsScreen(
          namespace: namespace,
          namespaceRepository: GatewayNamespaceRepository(),
          storageService: LocalStorageService(),
          onNamespaceChanged: (_) {},
          serviceStatusLabel: '已连接',
          lastRefreshAt: DateTime(2026, 12, 6, 20, 42),
        ),
      ),
    );
    await tester.pumpAndSettle();

    ServiceRegistry.connectionPathTracker.reportSuccess(
      original: config,
      effective: config.copyWith(baseUrl: config.lanBaseUrl),
    );

    await tester.pump();
    // 旧版冗余标题与重复红字清理行已移除
    expect(find.text('当前工作台'), findsNothing);
    expect(find.text('配置'), findsNothing);
    expect(find.text('状态与维护'), findsNothing);
    expect(find.text('会话'), findsNothing);
    expect(find.text('一键清理图片与头像缓存'), findsNothing);

    // 新版摘要卡与 4 大语义分组标题
    expect(
      find.byKey(const ValueKey('settings-workspace-summary-card')),
      findsOneWidget,
    );
    expect(find.text('主开发网关'), findsOneWidget);
    expect(find.text('@tester'), findsOneWidget);
    expect(find.text('局域网直连'), findsOneWidget);
    expect(find.text('刷新 20:42'), findsNothing);
    expect(find.text('模型与扩展'), findsOneWidget);
    expect(find.text('智能与协作'), findsOneWidget);

    await tester.scrollUntilVisible(
      find.text('退出当前空间'),
      240,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(find.text('体验与安全'), findsOneWidget);
    expect(find.text('系统与关于'), findsOneWidget);
    expect(find.text('正常'), findsNothing);
    expect(find.text('自动'), findsNothing);
    expect(find.text('仅清除当前空间保存在手机上的登录信息，不影响服务端数据'), findsNothing);
  });

  testWidgets('空间行进入空间与连接，再进入诊断', (tester) async {
    SharedPreferences.setMockInitialValues({});

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: SettingsScreen(
          namespace: namespace,
          namespaceRepository: GatewayNamespaceRepository(),
          storageService: LocalStorageService(),
          onNamespaceChanged: (_) {},
          serviceStatusLabel: '连接异常',
          lastRefreshAt: null,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('连接异常'), findsOneWidget);
    expect(find.text('未刷新'), findsNothing);

    await tester.tap(find.byKey(const ValueKey('settings-space-row')));
    await tester.pumpAndSettle();
    expect(find.byType(GatewayConnectionScreen), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('settings-diagnostics-row')));
    await tester.pumpAndSettle();
    expect(find.byType(DiagnosticsScreen), findsOneWidget);

    await tester.pageBack();
    await tester.pumpAndSettle();

    expect(find.byType(GatewayConnectionScreen), findsOneWidget);
  });

  testWidgets('SessionDrawerFloatingHeader 支持点击状态行直达诊断或设置', (tester) async {
    var tapped = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionDrawerFloatingHeader(
            brand: const Icon(Icons.bolt),
            status: '连接异常',
            onTapStatus: () => tapped = true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('drawer-status-tap-target')));
    expect(tapped, isTrue);
  });
}
