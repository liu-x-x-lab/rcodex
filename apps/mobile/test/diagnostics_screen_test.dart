import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/diagnostics_info.dart';
import 'package:remote_vibecoding_mobile/screens/diagnostics_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_quality.dart';
import 'package:remote_vibecoding_mobile/services/p2p_probe_service.dart';
import 'package:remote_vibecoding_mobile/services/p2p_tunnel_service.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';

void main() {
  tearDown(AppToast.dismiss);
  for (final version in ['2.2.0', 'v2.2.0']) {
    testWidgets('诊断主卡拆分服务名与版本 $version', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: DiagnosticsScreen(
            config: _config,
            spaceName: '家里-中继',
            connectionLabel: '局域网直连',
            lastRefreshAt: null,
            gatewayApi: _DiagnosticsGatewayApi(
              DiagnosticsInfoModel.fromJson({
                ..._baseJson,
                'gatewayName': ' remote-vibecoding-gateway ',
                'gatewayVersion': version,
                'agentProviders': {'items': <Map<String, dynamic>>[]},
              }),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('remote-vibecoding-gateway'), findsOneWidget);
      expect(find.text('v2.2.0'), findsOneWidget);
      expect(
        tester.getTopRight(find.text('v2.2.0')).dx,
        tester.getTopRight(find.text('家里-中继')).dx,
      );
    });
  }

  testWidgets('首次加载失败仍能查看本机连接记录，摘要确认后才复制', (tester) async {
    final quality = GatewayConnectionQuality();
    addTearDown(quality.dispose);
    quality.recordTransportFailure(_config);
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String;
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: DiagnosticsScreen(
          config: _config,
          connectionLabel: '未连接',
          lastRefreshAt: null,
          gatewayApi: _UnavailableDiagnosticsApi(),
          connectionQuality: quality,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('连接质量'), findsNothing);
    await tester.tap(find.text('高级网络与服务端详情'));
    await tester.pumpAndSettle();
    expect(find.text('当前无法读取服务端诊断信息'), findsOneWidget);
    expect(find.text('连接质量'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('diagnostics-copy-summary')));
    await tester.pumpAndSettle();
    expect(find.text('诊断摘要（已脱敏）'), findsOneWidget);
    expect(copied, isNull);
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(copied, isNull);
    await tester.tap(find.byKey(const ValueKey('diagnostics-copy-summary')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('复制摘要'));
    await tester.pumpAndSettle();
    expect(copied, contains('network_error'));
    expect(copied, isNot(contains(_config.baseUrl)));
    expect(copied, isNot(contains(_config.username)));
    expect(copied, isNot(contains(_config.token)));
    expect(find.text('诊断摘要已复制'), findsOneWidget);
    await tester.pump(AppToast.defaultDuration);
    await tester.pumpAndSettle();
    expect(find.text('诊断摘要已复制'), findsNothing);
  });

  testWidgets('刷新失败保留上次诊断快照并标明旧数据', (tester) async {
    final api = _ChangingDiagnosticsApi();
    await tester.pumpWidget(
      MaterialApp(
        home: DiagnosticsScreen(
          config: _config,
          connectionLabel: '已连接',
          lastRefreshAt: null,
          gatewayApi: api,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('连接质量'), findsNothing);
    await tester.tap(find.text('高级网络与服务端详情'));
    await tester.pumpAndSettle();
    expect(find.text('rCodex Gateway'), findsNWidgets(2));
    api.fail = true;
    await tester.tap(find.byIcon(Icons.refresh));
    await tester.pumpAndSettle();
    expect(find.text('rCodex Gateway'), findsNWidgets(2));
    expect(find.text('刷新失败，当前显示上次读取的数据。'), findsOneWidget);
  });
  test('统一 Provider 诊断最多解析 65 项且不回退旧字段', () {
    final diagnostics = DiagnosticsInfoModel.fromJson({
      ..._baseJson,
      'agentProviders': {
        'items': [
          for (var index = 0; index < 70; index += 1)
            {
              'providerConfigId': 'provider-$index',
              'type': index == 0 ? 'deepseek-harness' : 'pi-agent',
              'sessionProvider': index == 0 ? 'deepseek-harness' : 'pi-agent',
              'displayName': index == 0 ? '我的 DSH' : 'PI $index',
              'enabled': true,
              'configured': true,
              'status': index == 0 ? 'ready' : 'on-demand',
              'capabilities': {
                'sessionTypes': ['development'],
                'actions': {'interrupt': true, 'rebuild': true},
                'runtimeConfig': {
                  'model': true,
                  'permissionModes': index == 0 ? ['ask', 'full'] : [],
                },
                'features': {'diagnostics': true},
              },
            },
        ],
        'codex': {'command': 'legacy-codex', 'appServerPort': 8899},
        'claudeCode': {'enabled': true, 'available': true},
      },
    });

    expect(diagnostics.agentProviders.items, hasLength(65));
    expect(diagnostics.agentProviders.items.first.displayName, '我的 DSH');
    expect(
      diagnostics
          .agentProviders
          .items
          .first
          .capabilities
          .runtimeConfig
          .permissionModes,
      ['ask', 'full'],
    );
    expect(
      diagnostics.agentProviders.items.any(
        (item) => item.displayName == 'Codex',
      ),
      isFalse,
    );
  });

  test('统一 Provider 诊断缺少 items 时拒绝旧响应', () {
    expect(
      () => DiagnosticsInfoModel.fromJson({
        ..._baseJson,
        'agentProviders': {
          'codex': {'command': 'codex', 'appServerPort': 8899},
          'claudeCode': {'enabled': true, 'available': false, 'error': '未找到命令'},
        },
      }),
      throwsA(isA<FormatException>()),
    );
  });

  testWidgets('诊断页面展示所有统一 Provider 的用户可读状态', (tester) async {
    final diagnostics = DiagnosticsInfoModel.fromJson({
      ..._baseJson,
      'agentProviders': {
        'items': [
          {
            'providerConfigId': 'provider-dsh',
            'type': 'deepseek-harness',
            'sessionProvider': 'deepseek-harness',
            'displayName': '我的 DSH',
            'enabled': true,
            'configured': true,
            'status': 'ready',
          },
          {
            'providerConfigId': 'provider-pi',
            'type': 'pi-agent',
            'sessionProvider': 'pi-agent',
            'displayName': 'PI Agent',
            'enabled': true,
            'configured': true,
            'status': 'on-demand',
          },
        ],
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        home: DiagnosticsScreen(
          config: _config,
          connectionLabel: '已连接',
          lastRefreshAt: DateTime.utc(2026, 9, 12),
          gatewayApi: _DiagnosticsGatewayApi(diagnostics),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('连接质量'), findsNothing);
    await tester.tap(find.text('高级网络与服务端详情'));
    await tester.pumpAndSettle();

    expect(find.text('我的 DSH'), findsOneWidget);
    expect(find.text('配置完整'), findsOneWidget);
    expect(find.text('PI Agent'), findsOneWidget);
    expect(find.text('首次使用时准备'), findsOneWidget);
    expect(find.text('legacy-codex'), findsNothing);
  });

  testWidgets('连接诊断页一键触发 P2P 打洞探测并展示结果与 RTT', (tester) async {
    final diagnostics = DiagnosticsInfoModel.fromJson({
      ..._baseJson,
      'agentProviders': {'items': <Map<String, dynamic>>[]},
    });
    final probeService = _FakeP2pProbeService(
      P2pProbeResult(
        success: true,
        hitPath: P2pHitPath.ipv4HolePunch,
        directRttMs: 22,
        relayRttMs: 74,
        clientNatType: P2pNatType.cone,
        gatewayNatType: P2pNatType.symmetric,
        testedAt: DateTime.utc(2026, 12, 8),
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: DiagnosticsScreen(
          config: _config,
          connectionLabel: '已连接',
          lastRefreshAt: DateTime.utc(2026, 9, 12),
          gatewayApi: _DiagnosticsGatewayApi(diagnostics),
          p2pProbeService: probeService,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('连接质量'), findsNothing);
    await tester.tap(find.text('高级网络与服务端详情'));
    await tester.pumpAndSettle();

    expect(find.text('连接通道'), findsOneWidget);
    final probeBtn = find.byKey(const ValueKey('diagnostics-p2p-probe-button'));
    await tester.scrollUntilVisible(
      probeBtn,
      150,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(find.text('P2P 直连探测'), findsOneWidget);
    await tester.tap(probeBtn);
    await tester.pumpAndSettle();

    expect(find.text('打洞成功'), findsOneWidget);
    expect(find.text('IPv4 打洞'), findsOneWidget);
    expect(find.text('22 ms / 74 ms'), findsOneWidget);
    expect(find.text('NAT 类型'), findsOneWidget);
    expect(find.text('手机 锥形 NAT · 网关 对称 NAT'), findsOneWidget);
    expect(find.text('重新探测 P2P'), findsOneWidget);
    expect(find.text('隧道状态'), findsOneWidget);
    expect(find.text('隧道 RTT'), findsOneWidget);
    expect(find.text('活跃流数'), findsOneWidget);
  });

  testWidgets('Relay 自动模式下诊断页展示立即重连 P2P 按钮并触发 reconnectNow', (tester) async {
    final diagnostics = DiagnosticsInfoModel.fromJson({
      ..._baseJson,
      'agentProviders': {'items': <Map<String, dynamic>>[]},
    });
    final fakeTunnel = _FakeReconnectP2pTunnelService();
    addTearDown(fakeTunnel.dispose);
    const relayAutoConfig = AuthConfig(
      baseUrl: 'https://relay.rcodex.org/gw-0123456789abcdef',
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.autoLan,
    );

    await tester.pumpWidget(
      MaterialApp(
        home: DiagnosticsScreen(
          config: relayAutoConfig,
          connectionLabel: '已连接',
          lastRefreshAt: DateTime.utc(2026, 9, 12),
          gatewayApi: _DiagnosticsGatewayApi(diagnostics),
          p2pTunnelService: fakeTunnel,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('连接质量'), findsNothing);
    await tester.tap(find.text('高级网络与服务端详情'));
    await tester.pumpAndSettle();

    final reconnectBtn = find.byKey(
      const ValueKey('diagnostics-p2p-reconnect-button'),
    );
    await tester.scrollUntilVisible(
      reconnectBtn,
      150,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(find.text('立即重连 P2P'), findsOneWidget);
    await tester.tap(reconnectBtn);
    await tester.pump();
    expect(fakeTunnel.reconnectNowCalls, 1);
  });

  testWidgets('局域网直连模式下诊断页禁用 P2P 打洞探测按钮', (tester) async {
    final diagnostics = DiagnosticsInfoModel.fromJson({
      ..._baseJson,
      'agentProviders': {'items': <Map<String, dynamic>>[]},
    });
    const lanAutoConfig = AuthConfig(
      baseUrl: 'https://relay.rcodex.org/gw-0123456789abcdef',
      lanBaseUrl: 'http://192.168.1.10:8787',
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.autoLan,
    );
    ServiceRegistry.connectionPathTracker.reportSuccess(
      original: lanAutoConfig,
      effective: lanAutoConfig.copyWith(baseUrl: 'http://192.168.1.10:8787'),
    );
    addTearDown(ServiceRegistry.connectionPathTracker.reset);

    await tester.pumpWidget(
      MaterialApp(
        home: DiagnosticsScreen(
          config: lanAutoConfig,
          connectionLabel: '已连接',
          lastRefreshAt: DateTime.utc(2026, 9, 12),
          gatewayApi: _DiagnosticsGatewayApi(diagnostics),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('连接质量'), findsNothing);
    await tester.tap(find.text('高级网络与服务端详情'));
    await tester.pumpAndSettle();

    final probeBtn = find.byKey(const ValueKey('diagnostics-p2p-probe-button'));
    await tester.scrollUntilVisible(
      probeBtn,
      150,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();

    final buttonWidget = tester.widget<ButtonStyleButton>(probeBtn);
    expect(buttonWidget.onPressed, isNull);
  });
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

const _baseJson = <String, dynamic>{
  'gatewayName': 'rCodex Gateway',
  'gatewayVersion': '1.0.0',
  'timestamp': '2026-09-12T00:00:00.000Z',
  'allowedFilesystemRoots': <String>[],
  'sessionCount': 1,
  'runningCount': 0,
  'pendingApprovalCount': 0,
  'sessionRuntime': {
    'turnLock': {'lockedCount': 0, 'lockedSessionIds': <String>[]},
  },
};

class _DiagnosticsGatewayApi extends GatewayApi {
  const _DiagnosticsGatewayApi(this.diagnostics);

  final DiagnosticsInfoModel diagnostics;

  @override
  Future<DiagnosticsInfoModel> fetchDiagnostics(AuthConfig config) async {
    return diagnostics;
  }
}

class _UnavailableDiagnosticsApi extends GatewayApi {
  @override
  Future<DiagnosticsInfoModel> fetchDiagnostics(AuthConfig config) async {
    throw Exception('连接失败');
  }
}

class _FakeP2pProbeService extends P2pProbeService {
  _FakeP2pProbeService(this.result);

  final P2pProbeResult result;

  @override
  Future<P2pProbeResult> runProbe(
    AuthConfig config, {
    String? stunHost,
    int stunPort = kP2pDefaultStunPort,
    List<P2pStunServer>? stunServers,
    int? timeoutMsOverride,
  }) async {
    return result;
  }
}

class _ChangingDiagnosticsApi extends GatewayApi {
  bool fail = false;
  @override
  Future<DiagnosticsInfoModel> fetchDiagnostics(AuthConfig config) async {
    if (fail) throw Exception('连接失败');
    return DiagnosticsInfoModel.fromJson({
      ..._baseJson,
      'agentProviders': {'items': <Map<String, dynamic>>[]},
    });
  }
}

class _FakeReconnectP2pTunnelService extends P2pTunnelService {
  int reconnectNowCalls = 0;

  @override
  Future<void> reconnectNow(AuthConfig config) async {
    reconnectNowCalls += 1;
  }
}
