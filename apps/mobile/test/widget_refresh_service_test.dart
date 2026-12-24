import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel('rcodex/widget');

  testWidgets('内部执行不触发普通系统通道', (tester) async {
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });
    for (final type in [
      'session-status',
      'session-finished',
      'approval-requested',
      'input-requested',
    ]) {
      final event = GatewayEvent(
        type: type,
        timestamp: '2026-01-01',
        sessionId: 'internal',
        payload: const {
          'session': {'internalOrigin': 'botgroup', 'status': 'completed'},
        },
      );
      ServiceRegistry.widgetRefresh.requestRefreshForEvent(event);
    }
    await tester.pump(const Duration(seconds: 2));
    expect(calls, isEmpty);
  });

  tearDown(() {
    ServiceRegistry.widgetRefresh.resetForTesting();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('配置快照源后 refreshNow 直推 publishSummarySnapshot，失败时降级 refreshWidgets', () async {
    final calls = <MethodCall>[];
    var shouldReturnPublished = true;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          if (call.method == 'publishSummarySnapshot') {
            return shouldReturnPublished;
          }
          return true;
        });

    const config = AuthConfig(
      baseUrl: 'https://relay.rcodex.org/gw-0123456789abcdef',
      token: 'tok',
      username: 'admin',
    );
    ServiceRegistry.widgetRefresh.configureSnapshotSource(
      config: config,
      namespaceId: 'ns-home',
      fetcher: (_) async => '{"gatewayName":"rCodex"}',
    );

    await ServiceRegistry.widgetRefresh.refreshNow();
    expect(calls.length, 1);
    expect(calls.single.method, 'publishSummarySnapshot');
    expect(calls.single.arguments, {
      'rawJson': '{"gatewayName":"rCodex"}',
      'namespaceId': 'ns-home',
    });

    // 等过节流窗口后再测返回 false 降级 refreshWidgets
    await Future<void>.delayed(const Duration(milliseconds: 2600));
    calls.clear();
    shouldReturnPublished = false;
    await ServiceRegistry.widgetRefresh.refreshNow();
    expect(calls.map((c) => c.method).toList(), [
      'publishSummarySnapshot',
      'refreshWidgets',
    ]);
  });

  test('监听 botgroup-update 与 taskbot-update 事件触发直推', () async {
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });

    const config = AuthConfig(
      baseUrl: 'https://relay.rcodex.org/gw-0123456789abcdef',
      token: 'tok',
      username: 'admin',
    );
    ServiceRegistry.widgetRefresh.configureSnapshotSource(
      config: config,
      namespaceId: 'ns-home',
      fetcher: (_) async => '{"gatewayName":"rCodex"}',
    );

    ServiceRegistry.widgetRefresh.requestRefreshForEvent(
      const GatewayEvent(
        type: 'botgroup-update',
        timestamp: '2026-12-09T09:00:00Z',
      ),
    );
    await Future<void>.delayed(const Duration(milliseconds: 1400));
    expect(calls.any((c) => c.method == 'publishSummarySnapshot'), isTrue);

    calls.clear();
    await Future<void>.delayed(const Duration(milliseconds: 5100));
    ServiceRegistry.widgetRefresh.requestRefreshForEvent(
      const GatewayEvent(
        type: 'taskbot-update',
        timestamp: '2026-12-09T09:00:06Z',
      ),
    );
    await Future<void>.delayed(const Duration(milliseconds: 1400));
    expect(calls.any((c) => c.method == 'publishSummarySnapshot'), isTrue);
  });
}
