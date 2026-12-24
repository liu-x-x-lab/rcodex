import 'package:shared_preferences/shared_preferences.dart';

class SessionDetailSettingsService {
  SessionDetailSettingsService();

  static const String _showRawEventsKey = 'session_detail_show_raw_events';

  // 原始事件会包含完整底层 JSON、diff 和命令输出，默认关闭以避免每次发消息后产生 MB 级流量。
  Future<bool> loadShowRawEvents() async {
    final preferences = await SharedPreferences.getInstance();
    return preferences.getBool(_showRawEventsKey) ?? false;
  }

  Future<void> saveShowRawEvents(bool enabled) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setBool(_showRawEventsKey, enabled);
  }
}
