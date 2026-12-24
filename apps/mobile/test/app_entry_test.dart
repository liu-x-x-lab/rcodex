import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('App 入口只启动移动端壳层', () {
    final source = File('lib/mobile_bootstrap.dart').readAsStringSync();

    expect(source, contains('RemoteVibeCodingApp'));
    expect(source, isNot(contains('app_entry.dart')));
    expect(source, isNot(contains('TargetPlatform')));
    expect(source, isNot(contains('desktop')));
  });

  test('iOS 专用入口只注册原生引擎，共享层不引入纯 Dart 实现', () {
    final ios = File('lib/main_ios.dart').readAsStringSync();
    expect(ios, contains('runMobileApp(IosNativeCryptoEngine())'));
    for (final source in [
      ios,
      File('lib/mobile_bootstrap.dart').readAsStringSync(),
      File(
        '../../packages/rcodex_protocol/lib/services/rcodex_crypto_engine.dart',
      ).readAsStringSync(),
    ]) {
      expect(source, isNot(contains('pure_dart_crypto_engine.dart')));
    }
  });
}
