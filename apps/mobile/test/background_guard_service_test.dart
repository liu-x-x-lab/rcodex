import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel('rcodex/background_guard');

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('getStatus 会解析原生后台守候状态', () async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          expect(call.method, 'getStatus');
          return {
            'supported': true,
            'enabled': true,
            'running': true,
            'message': '后台守候运行中',
          };
        });

    final status = await ServiceRegistry.backgroundGuard.getStatus();

    expect(status.supported, isTrue);
    expect(status.enabled, isTrue);
    expect(status.running, isTrue);
    expect(status.message, '后台守候运行中');
  });

  test('start 和 stop 会透传原生状态', () async {
    final calls = <String>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call.method);
          return {
            'supported': true,
            'enabled': call.method == 'start',
            'running': call.method == 'start',
            'message': call.method == 'start' ? '已开启' : '已关闭',
          };
        });

    final started = await ServiceRegistry.backgroundGuard.start();
    final stopped = await ServiceRegistry.backgroundGuard.stop();

    expect(calls, ['start', 'stop']);
    expect(started.running, isTrue);
    expect(stopped.running, isFalse);
  });
}
