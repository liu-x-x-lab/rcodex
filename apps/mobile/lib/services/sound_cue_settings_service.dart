import 'package:shared_preferences/shared_preferences.dart';

class SoundCueSettingsService {
  SoundCueSettingsService();

  static const String _soundCuesEnabledKey = 'sound_cues_enabled';

  // 关键状态提示音默认开启，让首次安装的用户也能即时收到提醒。
  Future<bool> loadEnabled() async {
    final preferences = await SharedPreferences.getInstance();
    return preferences.getBool(_soundCuesEnabledKey) ?? true;
  }

  Future<void> saveEnabled(bool enabled) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setBool(_soundCuesEnabledKey, enabled);
  }
}
