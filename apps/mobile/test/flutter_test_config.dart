import 'dart:async';

import 'package:rcodex_protocol/services/pure_dart_crypto_engine.dart';
import 'package:rcodex_protocol/services/rcodex_crypto_engine.dart';

// Flutter 测试直接运行各自的 main，不经过应用启动入口。
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  if (!kRcodexNativeCryptoOnly) {
    setRcodexCryptoEngine(createPureDartCryptoEngine());
  }
  await testMain();
}
