import 'package:flutter/services.dart';

import '../l10n/app_text.dart';

class BackgroundGuardStatus {
  const BackgroundGuardStatus({
    required this.supported,
    required this.enabled,
    required this.running,
    required this.message,
  });

  final bool supported;
  final bool enabled;
  final bool running;
  final String message;

  factory BackgroundGuardStatus.fromJson(Map<dynamic, dynamic>? json) {
    return BackgroundGuardStatus(
      supported: json?['supported'] == true,
      enabled: json?['enabled'] == true,
      running: json?['running'] == true,
      message: json?['message']?.toString() ?? AppText.current('后台守候状态未知。'),
    );
  }
}

class BackgroundGuardService {
  BackgroundGuardService();

  static const MethodChannel _channel = MethodChannel(
    'rcodex/background_guard',
  );

  Future<BackgroundGuardStatus> getStatus() async {
    return _invokeStatus('getStatus');
  }

  Future<BackgroundGuardStatus> start() async {
    return _invokeStatus('start');
  }

  Future<BackgroundGuardStatus> stop() async {
    return _invokeStatus('stop');
  }

  Future<BackgroundGuardStatus> _invokeStatus(String method) async {
    try {
      final result = await _channel.invokeMapMethod<String, dynamic>(method);
      return BackgroundGuardStatus.fromJson(result);
    } on MissingPluginException {
      return BackgroundGuardStatus(
        supported: false,
        enabled: false,
        running: false,
        message: AppText.current('当前平台暂不支持后台守候。'),
      );
    } on PlatformException catch (error) {
      return BackgroundGuardStatus(
        supported: true,
        enabled: false,
        running: false,
        message: error.message ?? AppText.current('后台守候启动失败，请稍后重试。'),
      );
    }
  }
}
