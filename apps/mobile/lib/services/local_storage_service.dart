import 'dart:convert';
import 'dart:math';

import 'package:shared_preferences/shared_preferences.dart';
import '../di/service_registry.dart';
import '../models/auth_config.dart';
import '../models/last_active_main_target.dart';
import '../models/remote_session.dart';
import '../models/runtime_model_catalog.dart';
import '../models/session_edge_switcher.dart';
import '../models/session_type.dart';
import 'gateway_endpoint.dart';
import 'widget_refresh_service.dart';
import 'storage/local_storage_models.dart';
export 'storage/local_storage_models.dart';
part 'storage/local_session_cache.dart';

class LocalStorageService with _LocalSessionCache {
  LocalStorageService({this.widgetRefresh});
  final WidgetRefreshService? widgetRefresh;
  static const _baseUrlKey = 'gateway_base_url';
  static const _lanBaseUrlKey = 'gateway_lan_base_url';
  static const _connectionModeKey = 'gateway_connection_mode';
  static const _usernameKey = 'gateway_username';
  static const _tokenKey = 'gateway_token';
  static const _widgetBaseUrlKey = 'gateway_widget_base_url';
  static const _widgetLanBaseUrlKey = 'gateway_widget_lan_base_url';
  static const _widgetConnectionModeKey = 'gateway_widget_connection_mode';
  static const _widgetUsernameKey = 'gateway_widget_username';
  static const _widgetTokenKey = 'gateway_widget_token';
  static const _expandedWorkspacePathsKey = 'expanded_workspace_paths';
  static const _collapsedWorkspacePathsKey = 'collapsed_workspace_paths';
  static const _sessionQuickPromptsKey = 'session_quick_prompts_v1';
  static const _hiddenDefaultSessionQuickPromptsKey =
      'hidden_default_session_quick_prompts_v1';
  static const _clientInstanceIdKey = 'rcodex_client_instance_id_v1';
  static const _sessionEdgePlacementKey = 'session_edge_placement_v1';
  static const _lastSessionTypeKey = 'session_create_type_v1';
  static const _sessionProviderPreferencePrefix =
      'session_provider_preference_v1';
  static const defaultSessionQuickPrompts = ['继续', '开干', '给我整理思路', '给我设计一下'];
  static const maxSessionQuickPrompts = 12;
  static const maxSessionQuickPromptLength = 120;

  Future<String> loadClientInstanceId() async {
    final preferences = await SharedPreferences.getInstance();
    final current = preferences.getString(_clientInstanceIdKey)?.trim();
    if (current != null && current.isNotEmpty) {
      return current;
    }

    final next = _createClientInstanceId();
    await preferences.setString(_clientInstanceIdKey, next);
    return next;
  }

  Future<AuthConfig?> loadAuthConfig() async {
    final preferences = await SharedPreferences.getInstance();
    final rawBaseUrl = preferences.getString(_baseUrlKey);
    final rawLanBaseUrl = preferences.getString(_lanBaseUrlKey);
    final connectionMode = GatewayConnectionMode.fromStorageValue(
      preferences.getString(_connectionModeKey),
    );
    final username = preferences.getString(_usernameKey);
    final token = preferences.getString(_tokenKey);

    if (rawBaseUrl == null || username == null || token == null) {
      return null;
    }

    try {
      final baseUrl = GatewayEndpoint.normalizeBaseUrl(rawBaseUrl);
      if (baseUrl != rawBaseUrl) {
        await preferences.setString(_baseUrlKey, baseUrl);
      }

      final lanBaseUrl = _tryNormalizeOptionalLanBaseUrl(rawLanBaseUrl);
      if (lanBaseUrl == null) {
        await preferences.remove(_lanBaseUrlKey);
        await preferences.remove(_widgetLanBaseUrlKey);
      } else if (lanBaseUrl != rawLanBaseUrl) {
        await preferences.setString(_lanBaseUrlKey, lanBaseUrl);
        await preferences.setString(_widgetLanBaseUrlKey, lanBaseUrl);
      }

      return AuthConfig(
        baseUrl: baseUrl,
        username: username,
        token: token,
        lanBaseUrl: lanBaseUrl,
        connectionMode: connectionMode,
      );
    } on FormatException {
      await clearAuthConfig();
      return null;
    }
  }

  String _createClientInstanceId() {
    final random = Random.secure();
    final bytes = List<int>.generate(16, (_) => random.nextInt(256));
    final suffix = bytes
        .map((item) => item.toRadixString(16).padLeft(2, '0'))
        .join();
    return 'app-${DateTime.now().millisecondsSinceEpoch.toRadixString(36)}-$suffix';
  }

  Future<void> saveAuthConfig(AuthConfig config) async {
    final preferences = await SharedPreferences.getInstance();
    final baseUrl = GatewayEndpoint.normalizeBaseUrl(config.baseUrl);
    final lanBaseUrl = _normalizeOptionalLanBaseUrl(config.lanBaseUrl);
    await preferences.setString(_baseUrlKey, baseUrl);
    if (lanBaseUrl == null) {
      await preferences.remove(_lanBaseUrlKey);
      await preferences.remove(_widgetLanBaseUrlKey);
    } else {
      await preferences.setString(_lanBaseUrlKey, lanBaseUrl);
      await preferences.setString(_widgetLanBaseUrlKey, lanBaseUrl);
    }
    await preferences.setString(
      _connectionModeKey,
      config.connectionMode.storageValue,
    );
    await preferences.setString(_usernameKey, config.username);
    await preferences.setString(_tokenKey, config.token);
    await preferences.setString(_widgetBaseUrlKey, baseUrl);
    await preferences.setString(
      _widgetConnectionModeKey,
      config.connectionMode.storageValue,
    );
    await preferences.setString(_widgetUsernameKey, config.username);
    await preferences.setString(_widgetTokenKey, config.token);
    await (widgetRefresh ?? ServiceRegistry.widgetRefresh).refreshNow();
  }

  Future<void> clearAuthConfig() async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.remove(_baseUrlKey);
    await preferences.remove(_lanBaseUrlKey);
    await preferences.remove(_connectionModeKey);
    await preferences.remove(_usernameKey);
    await preferences.remove(_tokenKey);
    await preferences.remove(_widgetBaseUrlKey);
    await preferences.remove(_widgetLanBaseUrlKey);
    await preferences.remove(_widgetConnectionModeKey);
    await preferences.remove(_widgetUsernameKey);
    await preferences.remove(_widgetTokenKey);
    await (widgetRefresh ?? ServiceRegistry.widgetRefresh).refreshNow();
  }

  Future<List<String>> loadExpandedWorkspacePaths() async {
    final preferences = await SharedPreferences.getInstance();
    return _normalizeStringList(
      preferences.getStringList(_expandedWorkspacePathsKey) ?? const [],
    );
  }

  Future<void> saveExpandedWorkspacePaths(List<String> workspacePaths) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setStringList(
      _expandedWorkspacePathsKey,
      _normalizeStringList(workspacePaths),
    );
  }

  Future<List<String>> loadCollapsedWorkspacePaths() async {
    final preferences = await SharedPreferences.getInstance();
    return _normalizeStringList(
      preferences.getStringList(_collapsedWorkspacePathsKey) ?? const [],
    );
  }

  Future<void> saveCollapsedWorkspacePaths(List<String> workspacePaths) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setStringList(
      _collapsedWorkspacePathsKey,
      _normalizeStringList(workspacePaths),
    );
  }

  Future<SessionType> loadLastSessionType() async {
    final preferences = await SharedPreferences.getInstance();
    return normalizeSessionType(preferences.getString(_lastSessionTypeKey));
  }

  Future<void> saveLastSessionType(SessionType sessionType) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString(_lastSessionTypeKey, sessionType.wireValue);
  }

  Future<String?> loadSessionProviderPreference(
    String namespaceId,
    AuthConfig config,
  ) async {
    final preferences = await SharedPreferences.getInstance();
    final value = preferences
        .getString(_sessionProviderPreferenceKey(namespaceId, config))
        ?.trim();
    return value == null || value.isEmpty ? null : value;
  }

  Future<void> saveSessionProviderPreference(
    String namespaceId,
    AuthConfig config,
    String? providerConfigId,
  ) async {
    final preferences = await SharedPreferences.getInstance();
    final key = _sessionProviderPreferenceKey(namespaceId, config);
    final normalized = providerConfigId?.trim() ?? '';
    if (normalized.isEmpty) {
      await preferences.remove(key);
      return;
    }
    await preferences.setString(key, normalized);
  }

  Future<SessionEdgePlacement> loadSessionEdgePlacement() async {
    final preferences = await SharedPreferences.getInstance();
    final raw = preferences.getString(_sessionEdgePlacementKey);
    if (raw == null || raw.trim().isEmpty) {
      return const SessionEdgePlacement();
    }

    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map) {
        return SessionEdgePlacement.fromJson(decoded.cast<String, dynamic>());
      }
    } catch (_) {
      // 损坏的位置偏好不应影响主页打开，清理后回退默认右侧位置。
    }
    await preferences.remove(_sessionEdgePlacementKey);
    return const SessionEdgePlacement();
  }

  Future<void> saveSessionEdgePlacement(SessionEdgePlacement placement) async {
    try {
      final preferences = await SharedPreferences.getInstance();
      await preferences.setString(
        _sessionEdgePlacementKey,
        jsonEncode(placement.normalized().toJson()),
      );
    } catch (_) {
      // 位置偏好保存失败不影响会话切换主流程。
    }
  }

  Future<List<String>> loadCustomSessionQuickPrompts() async {
    final preferences = await SharedPreferences.getInstance();
    return normalizeSessionQuickPrompts(
      preferences.getStringList(_sessionQuickPromptsKey) ?? const [],
    );
  }

  Future<List<String>> loadHiddenDefaultSessionQuickPrompts() async {
    final preferences = await SharedPreferences.getInstance();
    return normalizeSessionQuickPrompts(
      preferences.getStringList(_hiddenDefaultSessionQuickPromptsKey) ??
          const [],
    ).where(defaultSessionQuickPrompts.contains).toList();
  }

  Future<List<String>> loadSessionQuickPrompts() async {
    final customPrompts = await loadCustomSessionQuickPrompts();
    final hiddenDefaultPrompts = await loadHiddenDefaultSessionQuickPrompts();
    return normalizeSessionQuickPrompts([
      ...visibleDefaultSessionQuickPrompts(hiddenDefaultPrompts),
      ...customPrompts,
    ]);
  }

  Future<void> saveCustomSessionQuickPrompts(List<String> prompts) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setStringList(
      _sessionQuickPromptsKey,
      normalizeSessionQuickPrompts(prompts),
    );
  }

  Future<void> saveHiddenDefaultSessionQuickPrompts(
    List<String> prompts,
  ) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setStringList(
      _hiddenDefaultSessionQuickPromptsKey,
      normalizeSessionQuickPrompts(
        prompts,
      ).where(defaultSessionQuickPrompts.contains).toList(),
    );
  }

  List<String> visibleDefaultSessionQuickPrompts(
    List<String> hiddenDefaultPrompts,
  ) {
    final hidden = normalizeSessionQuickPrompts(
      hiddenDefaultPrompts,
    ).where(defaultSessionQuickPrompts.contains).toSet();
    return [
      for (final prompt in defaultSessionQuickPrompts)
        if (!hidden.contains(prompt)) prompt,
    ];
  }

  List<String> normalizeSessionQuickPrompts(List<String> values) {
    final normalized = <String>[];
    for (final value in values) {
      final compact = value.replaceAll(RegExp(r'\s+'), ' ').trim();
      final item = String.fromCharCodes(
        compact.runes.take(maxSessionQuickPromptLength),
      );
      if (item.isEmpty || normalized.contains(item)) {
        continue;
      }
      normalized.add(item);
      if (normalized.length >= maxSessionQuickPrompts) {
        break;
      }
    }
    return normalized;
  }

  List<String> _normalizeStringList(List<String> values) {
    final normalized = <String>[];
    for (final value in values) {
      final item = value.trim();
      if (item.isEmpty || normalized.contains(item)) {
        continue;
      }
      normalized.add(item);
    }
    return normalized;
  }

  String _sessionProviderPreferenceKey(String namespaceId, AuthConfig config) {
    final identity =
        '${namespaceId.trim()}|'
        '${GatewayEndpoint.normalizeBaseUrl(config.baseUrl)}';
    return '$_sessionProviderPreferencePrefix:'
        '${base64Url.encode(utf8.encode(identity))}';
  }

  String? _normalizeOptionalLanBaseUrl(String? rawLanBaseUrl) {
    final trimmed = rawLanBaseUrl?.trim();
    if (trimmed == null || trimmed.isEmpty) {
      return null;
    }

    return GatewayEndpoint.normalizeBaseUrl(trimmed);
  }

  String? _tryNormalizeOptionalLanBaseUrl(String? rawLanBaseUrl) {
    try {
      return _normalizeOptionalLanBaseUrl(rawLanBaseUrl);
    } on FormatException {
      return null;
    }
  }
}
