import 'package:flutter/services.dart';

import '../l10n/app_text.dart';

class AndroidSessionOverlayStatus {
  const AndroidSessionOverlayStatus({
    required this.supported,
    required this.permissionGranted,
    required this.enabled,
    required this.running,
    required this.message,
  });

  final bool supported;
  final bool permissionGranted;
  final bool enabled;
  final bool running;
  final String message;

  factory AndroidSessionOverlayStatus.fromJson(Map<dynamic, dynamic>? json) {
    return AndroidSessionOverlayStatus(
      supported: json?['supported'] == true,
      permissionGranted: json?['permissionGranted'] == true,
      enabled: json?['enabled'] == true,
      running: json?['running'] == true,
      message: json?['message']?.toString() ?? AppText.current('系统悬浮状态未知。'),
    );
  }
}

class AndroidSessionOverlayService {
  AndroidSessionOverlayService();

  static const MethodChannel _channel = MethodChannel('rcodex/session_overlay');

  Future<AndroidSessionOverlayStatus> getStatus() {
    return _invokeStatus('getStatus');
  }

  Future<AndroidSessionOverlayStatus> requestEnable() {
    return _invokeStatus('requestEnable');
  }

  Future<AndroidSessionOverlayStatus> disable() {
    return _invokeStatus('disable');
  }

  Future<AndroidSessionOverlayStatus> _invokeStatus(String method) async {
    try {
      final result = await _channel.invokeMapMethod<String, dynamic>(method);
      return AndroidSessionOverlayStatus.fromJson(result);
    } on MissingPluginException {
      return AndroidSessionOverlayStatus(
        supported: false,
        permissionGranted: false,
        enabled: false,
        running: false,
        message: AppText.current('当前平台暂不支持系统悬浮。'),
      );
    } on PlatformException catch (error) {
      return AndroidSessionOverlayStatus(
        supported: true,
        permissionGranted: false,
        enabled: false,
        running: false,
        message: error.message ?? AppText.current('系统悬浮切换失败，请稍后重试。'),
      );
    }
  }
}
