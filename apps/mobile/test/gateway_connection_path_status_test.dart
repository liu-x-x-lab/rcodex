import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_path_tracker.dart';
import 'package:remote_vibecoding_mobile/services/p2p_probe_service.dart';
import 'package:remote_vibecoding_mobile/services/p2p_tunnel_service.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_connection_path_status.dart';

void main() {
  const relaySnapshot = GatewayConnectionPathSnapshot(
    kind: GatewayConnectionPathKind.relay,
    baseUrl: 'https://relay.rcodex.org/gw-1234567890abcdef',
    gatewayId: 'gw-1234567890abcdef',
    confirmedAt: null,
    configIdentity: 'test',
  );

  testWidgets('Relay 快照显示可点击的中继连接标签', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: GatewayConnectionPathBadge(
            snapshot: relaySnapshot,
            namespaceName: '我的 Gateway',
            onOpenDiagnostics: () {},
          ),
        ),
      ),
    );

    expect(find.byKey(const ValueKey('gateway-relay-path-badge')), findsOne);
    expect(find.text('中继连接'), findsOneWidget);
    expect(find.byIcon(Icons.alt_route_rounded), findsOneWidget);
    expect(find.byIcon(Icons.cloud_outlined), findsNothing);
  });

  testWidgets('任务顶部栏模式使用中性色路径图标', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          appBar: AppBar(
            title: GatewayConnectionPathBadge(
              snapshot: relaySnapshot,
              namespaceName: '我的 Gateway',
              onOpenDiagnostics: () {},
              iconOnly: true,
            ),
          ),
        ),
      ),
    );

    expect(find.byKey(const ValueKey('gateway-relay-path-badge')), findsOne);
    final pathIconFinder = find.byIcon(Icons.alt_route_rounded);
    expect(pathIconFinder, findsOneWidget);
    expect(find.byIcon(Icons.cloud_outlined), findsNothing);
    expect(find.text('中继连接'), findsNothing);
    expect(find.byTooltip('中继连接'), findsOneWidget);
    final pathIcon = tester.widget<Icon>(pathIconFinder);
    final colorScheme = Theme.of(
      tester.element(find.byType(Scaffold)),
    ).colorScheme;
    expect(pathIcon.color, colorScheme.onSurfaceVariant);
    final badgeSize = tester.getSize(
      find.byKey(const ValueKey('gateway-relay-path-badge')),
    );
    expect(badgeSize.width, greaterThanOrEqualTo(40));
    expect(badgeSize.height, greaterThanOrEqualTo(40));
  });

  test('只有从非 Relay 进入 Relay 才需要提示', () {
    const unknown = GatewayConnectionPathSnapshot.unknown();
    const lan = GatewayConnectionPathSnapshot(
      kind: GatewayConnectionPathKind.lanDirect,
    );

    expect(isEnteringRelay(unknown, relaySnapshot), isTrue);
    expect(isEnteringRelay(lan, relaySnapshot), isTrue);
    expect(isEnteringRelay(relaySnapshot, relaySnapshot), isFalse);
    expect(isEnteringRelay(relaySnapshot, lan), isFalse);
  });

  test('中继轻提示在冷却窗口内不会重复触发', () {
    const lan = GatewayConnectionPathSnapshot(
      kind: GatewayConnectionPathKind.lanDirect,
    );
    final now = DateTime.utc(2026, 9, 20, 12);

    expect(
      shouldShowRelayConnectionNotice(
        previous: lan,
        next: relaySnapshot,
        lastShownAt: null,
        now: now,
      ),
      isTrue,
    );
    expect(
      shouldShowRelayConnectionNotice(
        previous: lan,
        next: relaySnapshot,
        lastShownAt: now.subtract(const Duration(seconds: 59)),
        now: now,
      ),
      isFalse,
    );
    expect(
      shouldShowRelayConnectionNotice(
        previous: lan,
        next: relaySnapshot,
        lastShownAt: now.subtract(const Duration(seconds: 60)),
        now: now,
      ),
      isTrue,
    );
    expect(
      shouldShowRelayConnectionNotice(
        previous: relaySnapshot,
        next: relaySnapshot,
        lastShownAt: null,
        now: now,
      ),
      isFalse,
    );
  });

  test('系统时间回拨后允许重新建立中继提示基准', () {
    const lan = GatewayConnectionPathSnapshot(
      kind: GatewayConnectionPathKind.lanDirect,
    );
    final now = DateTime.utc(2026, 9, 20, 12);

    expect(
      shouldShowRelayConnectionNotice(
        previous: lan,
        next: relaySnapshot,
        lastShownAt: now.add(const Duration(minutes: 1)),
        now: now,
      ),
      isTrue,
    );
  });

  testWidgets('非 Relay 快照不占用首页空间', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: GatewayConnectionPathBadge(
            snapshot: GatewayConnectionPathSnapshot(
              kind: GatewayConnectionPathKind.lanDirect,
              baseUrl: 'http://192.168.1.10:8787',
              configIdentity: 'test',
            ),
            namespaceName: '我的 Gateway',
            onOpenDiagnostics: _noop,
          ),
        ),
      ),
    );

    expect(
      find.byKey(const ValueKey('gateway-relay-path-badge')),
      findsNothing,
    );
    expect(find.text('中继连接'), findsNothing);
  });

  testWidgets('点击标签展示连接详情并可进入诊断', (tester) async {
    var diagnosticsOpened = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: GatewayConnectionPathBadge(
            snapshot: relaySnapshot,
            namespaceName: '我的 Gateway',
            onOpenDiagnostics: () => diagnosticsOpened = true,
          ),
        ),
      ),
    );

    await tester.tap(find.text('中继连接'));
    await tester.pumpAndSettle();

    expect(find.text('连接详情'), findsOneWidget);
    expect(find.text('我的 Gateway'), findsOneWidget);
    expect(find.text('gw-1234567890abcdef'), findsOneWidget);
    expect(
      find.text('https://relay.rcodex.org/gw-1234567890abcdef'),
      findsOneWidget,
    );
    expect(find.text('当前通过 rCodex 中继服务器连接 Gateway。'), findsOneWidget);

    await tester.tap(find.text('连接诊断'));
    await tester.pumpAndSettle();
    expect(diagnosticsOpened, isTrue);
    expect(find.text('连接详情'), findsNothing);
  });

  testWidgets('P2P 加密直连详情页展示语义文案且不暴露回环代理端口', (tester) async {
    const p2pSnapshot = GatewayConnectionPathSnapshot(
      kind: GatewayConnectionPathKind.p2pDirect,
      baseUrl: 'http://127.0.0.1:54321',
      gatewayId: 'gw-1234567890abcdef',
      configIdentity: 'test',
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => showGatewayConnectionPathDetails(
                context: context,
                snapshot: p2pSnapshot,
                namespaceName: '我的 Gateway',
                onOpenDiagnostics: _noop,
              ),
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();

    expect(find.text('P2P 加密直连'), findsOneWidget);
    expect(find.text('当前已通过端到端加密 P2P 隧道直连 Gateway。'), findsOneWidget);
    expect(find.text('http://127.0.0.1:54321'), findsNothing);
  });

  testWidgets('顶栏 badge 在后台打洞中静默不弹转圈徽章，详情抽屉保留实时进度，连通后展示 P2P 标识', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: GatewayConnectionPathBadge(
            snapshot: relaySnapshot,
            p2pTunnel: P2pTunnelSnapshot(state: P2pTunnelState.connecting),
            namespaceName: '我的 Gateway',
            onOpenDiagnostics: _noop,
            iconOnly: true,
          ),
        ),
      ),
    );
    expect(find.byKey(const ValueKey('gateway-p2p-punching-badge')), findsNothing);
    expect(find.text('打洞中'), findsNothing);
    expect(find.byKey(const ValueKey('gateway-relay-path-badge')), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('gateway-relay-path-badge')));
    await tester.pumpAndSettle();
    expect(find.text('打洞进行中…'), findsOneWidget);
    Navigator.of(tester.element(find.text('打洞进行中…'))).pop();
    await tester.pumpAndSettle();

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: GatewayConnectionPathBadge(
            snapshot: GatewayConnectionPathSnapshot(
              kind: GatewayConnectionPathKind.p2pDirect,
              baseUrl: 'http://127.0.0.1:54321',
            ),
            p2pTunnel: P2pTunnelSnapshot(
              state: P2pTunnelState.connected,
              localProxyBaseUrl: 'http://127.0.0.1:54321',
              localPort: 54321,
              rttMs: 21,
            ),
            namespaceName: '我的 Gateway',
            onOpenDiagnostics: _noop,
            iconOnly: true,
          ),
        ),
      ),
    );
    expect(find.byKey(const ValueKey('gateway-p2p-path-badge')), findsOneWidget);
    expect(find.text('P2P'), findsOneWidget);
  });

  testWidgets('连接详情弹窗展示 P2P 协议族与中继模式下的重试直连动作', (tester) async {
    const p2pSnapshot = GatewayConnectionPathSnapshot(
      kind: GatewayConnectionPathKind.p2pDirect,
      baseUrl: 'http://127.0.0.1:54321',
      gatewayId: 'gw-1234567890abcdef',
      configIdentity: 'test',
    );
    var retryCalled = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => Column(
              children: [
                TextButton(
                  onPressed: () => showGatewayConnectionPathDetails(
                    context: context,
                    snapshot: p2pSnapshot,
                    p2pTunnel: const P2pTunnelSnapshot(
                      state: P2pTunnelState.connected,
                      localProxyBaseUrl: 'http://127.0.0.1:54321',
                      localPort: 54321,
                      peerFamily: P2pCandidateFamily.ipv6,
                      rttMs: 22,
                    ),
                    namespaceName: '我的 Gateway',
                    onOpenDiagnostics: _noop,
                    onRetryDirect: () => retryCalled += 1,
                  ),
                  child: const Text('打开P2P'),
                ),
                TextButton(
                  onPressed: () => showGatewayConnectionPathDetails(
                    context: context,
                    snapshot: relaySnapshot,
                    namespaceName: '我的 Gateway',
                    onOpenDiagnostics: _noop,
                    onRetryDirect: () => retryCalled += 1,
                  ),
                  child: const Text('打开Relay'),
                ),
              ],
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开P2P'));
    await tester.pumpAndSettle();
    expect(find.text('已连接 · IPv6 · 22 ms'), findsOneWidget);
    expect(find.text('重试直连'), findsNothing);
    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();

    await tester.tap(find.text('打开Relay'));
    await tester.pumpAndSettle();
    expect(find.text('重试直连'), findsOneWidget);
    await tester.tap(find.text('重试直连'));
    await tester.pumpAndSettle();
    expect(retryCalled, 1);
  });

  testWidgets('P2P 熔断后顶栏收敛为中继态，详情页显示暂不可用且保留手动重试入口', (tester) async {
    const exhaustedTunnel = P2pTunnelSnapshot.disconnected(
      lastDisconnectedReason: 'exhausted',
      exhausted: true,
    );
    var retryCalled = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => Column(
              children: [
                const GatewayConnectionPathBadge(
                  snapshot: relaySnapshot,
                  p2pTunnel: exhaustedTunnel,
                  namespaceName: '我的 Gateway',
                  onOpenDiagnostics: _noop,
                ),
                TextButton(
                  onPressed: () => showGatewayConnectionPathDetails(
                    context: context,
                    snapshot: relaySnapshot,
                    p2pTunnel: exhaustedTunnel,
                    namespaceName: '我的 Gateway',
                    onOpenDiagnostics: _noop,
                    onRetryDirect: () => retryCalled += 1,
                  ),
                  child: const Text('查看详情'),
                ),
              ],
            ),
          ),
        ),
      ),
    );

    expect(find.byKey(const ValueKey('gateway-p2p-punching-badge')), findsNothing);
    expect(find.byKey(const ValueKey('gateway-relay-path-badge')), findsOneWidget);
    expect(find.text('打洞中'), findsNothing);
    expect(find.text('中继连接'), findsOneWidget);

    await tester.tap(find.text('查看详情'));
    await tester.pumpAndSettle();
    expect(find.text('暂不可用（已切中继）'), findsOneWidget);
    expect(find.text('重试直连'), findsOneWidget);
    await tester.tap(find.text('重试直连'));
    await tester.pumpAndSettle();
    expect(retryCalled, 1);
  });
}

void _noop() {}
