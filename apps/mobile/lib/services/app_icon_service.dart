import 'package:flutter/services.dart';

import '../models/app_icon_preset.dart';

/// 桌面应用图标原生切换桥接（Android activity-alias / iOS CFBundleAlternateIcons）。
class AppIconService {
  AppIconService();

  static const MethodChannel _defaultChannel = MethodChannel('rcodex/app_icon');

  Future<bool> setLauncherIcon(
    AppIconPreset preset, {
    MethodChannel? channel,
  }) async {
    final targetChannel = channel ?? _defaultChannel;
    try {
      final result = await targetChannel.invokeMethod<bool>('setIcon', {
        'iconId': preset.iconId,
        'androidAliasSuffix': preset.androidAliasSuffix,
        'iosAlternateName': preset.iosAlternateName,
      });
      return result ?? true;
    } on MissingPluginException {
      // 单测及非支持平台无原生通道时静默回退，不阻断本地偏好持久化。
      return false;
    }
  }
}
