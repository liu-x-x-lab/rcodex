import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_proxy_settings_screen.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

class _Api extends GatewayApi {
  int saves = 0;
  @override
  Future<NetworkProxySettingsModel> fetchSystemProxySettings(
    AuthConfig config,
  ) async => const NetworkProxySettingsModel(
    mode: NetworkProxyMode.manual,
    httpProxy: '',
    httpsProxy: '',
    allProxy: 'http://127.0.0.1:7890',
    noProxy: [],
    bypassPrivateNetworks: true,
    proxyRelayWs: false,
    enabled: true,
    effectiveSource: 'manual',
    auth: NetworkProxyAuthModel(username: 'user', hasPassword: true),
    envPreview: NetworkProxyEnvPreviewModel(
      hasEnvProxy: false,
      httpProxyMasked: null,
      httpsProxyMasked: null,
      allProxyMasked: null,
    ),
    builtinNoProxy: [],
    activeLongLivedRuntimes: ['codex-app-server'],
    updatedAt: '',
  );
  @override
  Future<NetworkProxySettingsModel> updateSystemProxySettings(
    AuthConfig config,
    NetworkProxyUpdateInput input,
  ) async {
    saves++;
    throw Exception('secret');
  }

  @override
  Future<NetworkProxyTestResultModel> testSystemProxySettings(
    AuthConfig config, {
    NetworkProxyUpdateInput? draft,
    String? targetUrl,
  }) async => const NetworkProxyTestResultModel(
    ok: true,
    targetUrl: '',
    viaProxy: true,
    proxyProtocol: 'http',
    statusCode: 204,
    latencyMs: 148,
    errorCode: null,
    message: 'ok',
    hint: null,
  );
}

void main() {
  testWidgets('公网 Relay 代理须主动确认，确认后仍需手动保存', (tester) async {
    final api = _Api();
    await tester.pumpWidget(
      MaterialApp(
        home: GatewayProxySettingsScreen(
          api: api,
          config: const AuthConfig(
            baseUrl: 'https://relay.rcodex.org/gw-0123456789abcdef',
            username: 'demo',
            token: '',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('高级设置'));
    await tester.pumpAndSettle();
    final relay = find.text('Relay 远程隧道走代理');
    await tester.ensureVisible(relay);
    await tester.pumpAndSettle();
    await tester.tap(relay);
    await tester.pumpAndSettle();
    expect(find.text('先测试'), findsOneWidget);
    await tester.tap(find.text('仍要开启'));
    await tester.pumpAndSettle();
    expect(api.saves, 0);
    expect(tester.widget<Switch>(find.byType(Switch).last).value, isTrue);
  });

  for (final width in [320.0, 360.0, 393.0]) {
    testWidgets('网络代理 $width dp 测试结果失效与保存失败恢复', (tester) async {
      tester.view.physicalSize = Size(width, 740);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final api = _Api();
      await tester.pumpWidget(
        MaterialApp(
          theme: width == 360
              ? AppThemeFactory.warmCharcoal()
              : AppThemeFactory.warmPaper(),
          home: GatewayProxySettingsScreen(
            api: api,
            config: const AuthConfig(
              baseUrl: 'http://localhost',
              username: 'a',
              token: '',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('测试连通性'));
      await tester.pumpAndSettle();
      expect(find.textContaining('148 ms'), findsOneWidget);
      await tester.enterText(
        find.byType(TextField).first,
        'socks5h://127.0.0.1:7891',
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('148 ms'), findsNothing);
      await tester.tap(find.text('保存设置'));
      await tester.pumpAndSettle();
      expect(api.saves, 1);
      expect(find.text('socks5h://127.0.0.1:7891'), findsOneWidget);
      expect(find.textContaining('secret'), findsNothing);
      await tester.tap(find.textContaining('高级设置'));
      await tester.pumpAndSettle();
      expect(find.text('清除已保存认证'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
