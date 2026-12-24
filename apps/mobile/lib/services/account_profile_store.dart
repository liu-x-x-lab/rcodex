import 'dart:async';
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../l10n/app_text.dart';
import '../models/account_profile.dart';
import '../models/auth_config.dart';
import 'gateway_api.dart';
import 'gateway_api_exception.dart';
import 'gateway_endpoint.dart';

class AccountProfileStoreEntry {
  const AccountProfileStoreEntry({
    required this.profile,
    this.supported = true,
    this.loaded = false,
  });

  final AccountProfileModel profile;
  final bool supported;
  final bool loaded;
}

/// 移动端当前账号个人资料全局响应式仓库（按 Gateway + 用户名隔离缓存并持久化）。
class AccountProfileStore extends ChangeNotifier {
  AccountProfileStore({
    GatewayApi? gatewayApi,
    Future<SharedPreferences> Function()? preferencesProvider,
    DateTime Function()? clock,
  }) : _gatewayApi = gatewayApi ?? const GatewayApi(),
       _preferencesProvider =
           preferencesProvider ?? SharedPreferences.getInstance,
       _clock = clock ?? DateTime.now;

  static const String _prefsPrefix = 'account_profile_v1_';

  final GatewayApi _gatewayApi;
  final Future<SharedPreferences> Function() _preferencesProvider;
  final DateTime Function() _clock;

  final Map<String, AccountProfileStoreEntry> _entries =
      <String, AccountProfileStoreEntry>{};
  final Map<String, Future<AccountProfileStoreEntry?>> _inFlight =
      <String, Future<AccountProfileStoreEntry?>>{};
  final Map<String, DateTime> _lastSyncedAt = <String, DateTime>{};

  static String scopeKeyFor(AuthConfig config) {
    String normalizedBase;
    try {
      normalizedBase = GatewayEndpoint.normalizeBaseUrl(config.baseUrl);
    } catch (_) {
      normalizedBase = config.baseUrl.trim().replaceAll(RegExp(r'/+$'), '');
    }
    final normalizedUser = config.username.trim().toLowerCase();
    return '$normalizedBase|$normalizedUser';
  }

  static String _prefsKeyFor(String scopeKey) {
    final digest = sha256
        .convert(utf8.encode(scopeKey))
        .toString()
        .substring(0, 24);
    return '$_prefsPrefix$digest';
  }

  AccountProfileModel profileFor(AuthConfig config) {
    final key = scopeKeyFor(config);
    return _entries[key]?.profile ??
        AccountProfileModel.fallback(username: config.username);
  }

  bool isSupportedFor(AuthConfig config) {
    final key = scopeKeyFor(config);
    return _entries[key]?.supported ?? true;
  }

  String effectiveDisplayNameFor(AuthConfig? config) {
    if (config == null) return AppText.current('管理员');
    return profileFor(config).effectiveDisplayName;
  }

  Future<void> applyFromJson(AuthConfig config, Object? rawProfile) async {
    final parsed = AccountProfileModel.tryFromJson(rawProfile);
    if (parsed == null) return;
    await updateProfile(config, parsed, supported: true);
  }

  Future<void> updateProfile(
    AuthConfig config,
    AccountProfileModel profile, {
    bool supported = true,
  }) async {
    final key = scopeKeyFor(config);
    final prev = _entries[key];
    _entries[key] = AccountProfileStoreEntry(
      profile: profile,
      supported: supported,
      loaded: true,
    );
    _lastSyncedAt[key] = _clock();
    if (prev?.profile != profile || prev?.supported != supported) {
      notifyListeners();
    }
    try {
      final prefs = await _preferencesProvider();
      await prefs.setString(_prefsKeyFor(key), jsonEncode(profile.toJson()));
    } catch (_) {}
  }

  void markUnsupported(AuthConfig config) {
    final key = scopeKeyFor(config);
    final current = _entries[key];
    _entries[key] = AccountProfileStoreEntry(
      profile:
          current?.profile ??
          AccountProfileModel.fallback(username: config.username),
      supported: false,
      loaded: true,
    );
    _lastSyncedAt[key] = _clock();
    notifyListeners();
  }

  /// 在达到最小同步间隔后向网关重新拉取账号资料，确保网页端或同账号他端改头像/昵称后及时同步。
  Future<AccountProfileStoreEntry?> refreshIfStale(
    AuthConfig config, {
    Duration minInterval = const Duration(seconds: 2),
  }) {
    final key = scopeKeyFor(config);
    final cached = _entries[key];
    final lastSyncedAt = _lastSyncedAt[key];
    if (cached != null &&
        cached.loaded &&
        lastSyncedAt != null &&
        _clock().difference(lastSyncedAt) < minInterval) {
      return Future<AccountProfileStoreEntry?>.value(cached);
    }
    return ensureLoaded(config, forceRefresh: true);
  }

  Future<AccountProfileStoreEntry?> ensureLoaded(
    AuthConfig config, {
    bool forceRefresh = false,
  }) {
    final key = scopeKeyFor(config);
    final cached = _entries[key];
    if (!forceRefresh && cached != null && cached.loaded) {
      return Future<AccountProfileStoreEntry?>.value(cached);
    }
    final existing = _inFlight[key];
    if (existing != null) return existing;

    final future = _loadInternal(config, key).whenComplete(() {
      _inFlight.remove(key);
    });
    _inFlight[key] = future;
    return future;
  }

  Future<AccountProfileStoreEntry?> _loadInternal(
    AuthConfig config,
    String key,
  ) async {
    if (_entries[key] == null) {
      try {
        final prefs = await _preferencesProvider();
        final raw = prefs.getString(_prefsKeyFor(key));
        if (raw != null && raw.isNotEmpty) {
          final parsed = AccountProfileModel.tryFromJson(jsonDecode(raw));
          if (parsed != null) {
            _entries[key] = AccountProfileStoreEntry(
              profile: parsed,
              supported: true,
              loaded: false,
            );
            notifyListeners();
          }
        }
      } catch (_) {}
    }

    try {
      final fetched = await _gatewayApi.fetchAccountProfile(config);
      await updateProfile(config, fetched, supported: true);
      return _entries[key];
    } on GatewayApiException catch (error) {
      if (error.statusCode == 404) {
        markUnsupported(config);
        return _entries[key];
      }
      return _entries[key];
    } catch (_) {
      return _entries[key];
    }
  }

  @visibleForTesting
  void clearForTest() {
    _entries.clear();
    _inFlight.clear();
    _lastSyncedAt.clear();
    notifyListeners();
  }
}
