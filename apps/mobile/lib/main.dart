import 'dart:io';

import 'package:rcodex_protocol/services/pure_dart_crypto_engine.dart';
import 'package:rcodex_protocol/services/rcodex_crypto_engine.dart';

import 'mobile_bootstrap.dart';
import 'services/ios_native_crypto_engine.dart';

// 默认入口兼容直接 flutter run。iOS 归档使用独立入口，避免导入 Dart 加密实现。
void main() {
  runMobileApp(
    kRcodexNativeCryptoOnly || Platform.isIOS
        ? IosNativeCryptoEngine()
        : createPureDartCryptoEngine(),
  );
}
