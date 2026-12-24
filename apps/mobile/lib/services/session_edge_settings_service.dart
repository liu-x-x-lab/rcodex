import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

class SessionEdgeSettingsService extends ChangeNotifier {
  SessionEdgeSettingsService({
    Future<SharedPreferences> Function()? preferencesProvider,
  }) : _preferencesProvider =
           preferencesProvider ?? SharedPreferences.getInstance;

  static const String _enabledKey = 'session_edge_switcher_enabled_v1';

  final Future<SharedPreferences> Function() _preferencesProvider;
  bool _enabled = true;

  bool get enabled => _enabled;

  Future<bool> loadEnabled() async {
    final preferences = await _preferencesProvider();
    final value = preferences.getBool(_enabledKey) ?? true;
    if (_enabled != value) {
      _enabled = value;
      notifyListeners();
    }
    return value;
  }

  Future<void> saveEnabled(bool enabled) async {
    final preferences = await _preferencesProvider();
    await preferences.setBool(_enabledKey, enabled);
    if (_enabled == enabled) {
      return;
    }
    _enabled = enabled;
    notifyListeners();
  }
}
