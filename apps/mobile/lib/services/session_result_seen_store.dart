import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

class SessionResultSeenStore {
  SessionResultSeenStore({
    Future<SharedPreferences> Function()? preferencesProvider,
  }) : _preferencesProvider =
           preferencesProvider ?? SharedPreferences.getInstance;

  static const int maxEntriesPerNamespace = 24;
  static const String _seenKeyPrefix = 'session_result_seen_v1:';
  static const String _initializedKeyPrefix =
      'session_result_seen_initialized_v1:';

  final Future<SharedPreferences> Function() _preferencesProvider;
  final Map<String, Map<String, String>> _seenByNamespace = {};

  Future<void> initializeNamespace(
    String namespaceId,
    Map<String, String> currentMarkers,
  ) async {
    await _ensureLoaded(namespaceId, currentMarkers);
  }

  Future<Set<String>> unreadSessionIds(
    String namespaceId,
    Map<String, String> currentMarkers,
  ) async {
    final seen = await _ensureLoaded(namespaceId, currentMarkers);
    return currentMarkers.entries
        .where((entry) => seen[entry.key] != entry.value)
        .map((entry) => entry.key)
        .toSet();
  }

  Future<bool> isUnread(
    String namespaceId,
    String sessionId,
    String resultMarker,
  ) async {
    final seen = await _ensureLoaded(namespaceId, const {});
    return seen[sessionId] != resultMarker;
  }

  Future<void> markSeen(
    String namespaceId,
    String sessionId,
    String resultMarker,
  ) async {
    final normalizedSessionId = sessionId.trim();
    final normalizedMarker = resultMarker.trim();
    if (normalizedSessionId.isEmpty || normalizedMarker.isEmpty) {
      return;
    }

    final namespace = _normalizeNamespace(namespaceId);
    final seen = await _ensureLoaded(namespace, const {});
    if (seen[normalizedSessionId] == normalizedMarker) {
      return;
    }
    seen.remove(normalizedSessionId);
    seen[normalizedSessionId] = normalizedMarker;
    _trim(seen);
    await _persist(namespace, seen);
  }

  Future<Map<String, String>> _ensureLoaded(
    String namespaceId,
    Map<String, String> baselineMarkers,
  ) async {
    final namespace = _normalizeNamespace(namespaceId);
    final cached = _seenByNamespace[namespace];
    if (cached != null) {
      return cached;
    }

    final preferences = await _preferencesProvider();
    final initialized =
        preferences.getBool('$_initializedKeyPrefix$namespace') ?? false;
    Map<String, String>? seen;
    if (initialized) {
      seen = _decode(preferences.getString('$_seenKeyPrefix$namespace'));
    }

    // 首次升级或缓存损坏时，以当前可见结果建立已读基线，避免旧结果集中冒出未读点。
    if (seen == null) {
      seen = Map<String, String>.from(baselineMarkers);
      _trim(seen);
      await _persist(namespace, seen);
    }
    _seenByNamespace[namespace] = seen;
    return seen;
  }

  Map<String, String>? _decode(String? encoded) {
    if (encoded == null || encoded.trim().isEmpty) {
      return null;
    }
    try {
      final decoded = jsonDecode(encoded);
      if (decoded is! Map) {
        return null;
      }
      final result = <String, String>{};
      for (final entry in decoded.entries) {
        final key = entry.key.toString().trim();
        final value = entry.value?.toString().trim() ?? '';
        if (key.isNotEmpty && value.isNotEmpty) {
          result[key] = value;
        }
      }
      _trim(result);
      return result;
    } catch (_) {
      return null;
    }
  }

  Future<void> _persist(String namespace, Map<String, String> seen) async {
    final preferences = await _preferencesProvider();
    await preferences.setString('$_seenKeyPrefix$namespace', jsonEncode(seen));
    await preferences.setBool('$_initializedKeyPrefix$namespace', true);
  }

  void _trim(Map<String, String> seen) {
    while (seen.length > maxEntriesPerNamespace) {
      seen.remove(seen.keys.first);
    }
  }

  String _normalizeNamespace(String namespaceId) {
    final normalized = namespaceId.trim();
    return normalized.isEmpty ? 'default' : normalized;
  }
}
