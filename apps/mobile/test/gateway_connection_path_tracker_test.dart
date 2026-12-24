import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_path_tracker.dart';

void main() {
  const relayBaseUrl = 'https://relay.rcodex.org/gw-1234567890abcdef';
  const lanBaseUrl = 'http://192.168.1.10:8787';

  const autoConfig = AuthConfig(
    baseUrl: relayBaseUrl,
    lanBaseUrl: lanBaseUrl,
    connectionMode: GatewayConnectionMode.autoLan,
    username: 'admin',
    token: 'gateway-token',
  );

  test('首次 Relay 成功记录实际地址和 Gateway ID', () {
    final confirmedAt = DateTime.utc(2026, 9, 16, 12);
    final tracker = GatewayConnectionPathTracker(clock: () => confirmedAt);

    tracker.reportSuccess(
      original: autoConfig,
      effective: autoConfig.copyWith(baseUrl: relayBaseUrl),
    );

    expect(tracker.value.kind, GatewayConnectionPathKind.relay);
    expect(tracker.value.baseUrl, relayBaseUrl);
    expect(tracker.value.gatewayId, 'gw-1234567890abcdef');
    expect(tracker.value.confirmedAt, confirmedAt);
    expect(tracker.matches(autoConfig), isTrue);
  });

  test('局域网成功后切换 Relay 会产生一次状态变化', () {
    final tracker = GatewayConnectionPathTracker();
    var notifications = 0;
    tracker.addListener(() => notifications += 1);

    tracker.reportSuccess(
      original: autoConfig,
      effective: autoConfig.copyWith(baseUrl: lanBaseUrl),
    );
    tracker.reportSuccess(
      original: autoConfig,
      effective: autoConfig.copyWith(baseUrl: relayBaseUrl),
    );

    expect(tracker.value.kind, GatewayConnectionPathKind.relay);
    expect(notifications, 2);
  });

  test('相同实际路径不会重复通知', () {
    final tracker = GatewayConnectionPathTracker();
    var notifications = 0;
    tracker.addListener(() => notifications += 1);

    final effective = autoConfig.copyWith(baseUrl: relayBaseUrl);
    tracker.reportSuccess(original: autoConfig, effective: effective);
    tracker.reportSuccess(original: autoConfig, effective: effective);

    expect(tracker.value.kind, GatewayConnectionPathKind.relay);
    expect(notifications, 1);
  });

  test('非 Relay 主地址记录为主地址直连', () {
    const directConfig = AuthConfig(
      baseUrl: 'https://gateway.example.com',
      username: 'admin',
      token: 'gateway-token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    final tracker = GatewayConnectionPathTracker();

    tracker.reportSuccess(original: directConfig, effective: directConfig);

    expect(tracker.value.kind, GatewayConnectionPathKind.primaryDirect);
    expect(tracker.value.gatewayId, isNull);
  });

  test('不同配置身份不会匹配当前快照', () {
    final tracker = GatewayConnectionPathTracker();
    tracker.reportSuccess(original: autoConfig, effective: autoConfig);

    expect(
      tracker.matches(autoConfig.copyWith(username: 'another-user')),
      isFalse,
    );
    expect(
      tracker.matches(autoConfig.copyWith(token: 'rotated-token')),
      isTrue,
      reason: '配置身份不能包含 token',
    );
  });

  test('reset 清除当前路径且空状态不重复通知', () {
    final tracker = GatewayConnectionPathTracker();
    var notifications = 0;
    tracker.addListener(() => notifications += 1);
    tracker.reportSuccess(original: autoConfig, effective: autoConfig);

    tracker.reset();
    tracker.reset();

    expect(tracker.value.kind, GatewayConnectionPathKind.unknown);
    expect(notifications, 2);
  });

  test('P2P 加密直连记录为 p2pDirect 且保留原 Relay Gateway ID', () {
    final tracker = GatewayConnectionPathTracker();

    tracker.reportSuccess(
      original: autoConfig,
      effective: autoConfig.copyWith(baseUrl: 'http://127.0.0.1:54321'),
      isP2pDirect: true,
    );

    expect(tracker.value.kind, GatewayConnectionPathKind.p2pDirect);
    expect(tracker.value.gatewayId, 'gw-1234567890abcdef');
    expect(tracker.value.baseUrl, 'http://127.0.0.1:54321');
  });
}
