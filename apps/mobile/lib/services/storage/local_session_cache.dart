part of '../local_storage_service.dart';

/// 会话、模型目录和启动目标复用同一组命名空间键。
mixin _LocalSessionCache {
  static const _sessionListCachePrefix = 'session_list_cache_v1';
  static const _runtimeModelCatalogCachePrefix = 'runtime_model_catalog_v1';
  static const _lastActiveMainTargetPrefix = 'last_active_main_target_v1';

  Future<CachedSessionListSnapshot?> loadCachedSessionList(
    AuthConfig config, {
    String? namespaceId,
  }) async {
    final preferences = await SharedPreferences.getInstance();
    final key = _sessionListCacheKey(config, namespaceId: namespaceId);
    final raw = preferences.getString(key);
    if (raw == null || raw.trim().isEmpty) {
      return null;
    }

    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map) {
        await preferences.remove(key);
        return null;
      }

      final json = decoded.cast<String, dynamic>();
      // 旧模型序列化时丢失了内部来源，不能靠标题猜测，升级后重新拉取一次。
      if (json['sessionListVersion'] != 2) return null;
      final sessions = ((json['sessions'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => RemoteSessionModel.fromJson(item.cast<String, dynamic>()),
          )
          .where(
            (session) =>
                !session.isInternalManaged && session.id.trim().isNotEmpty,
          )
          .toList();
      final selectedSessionId = json['selectedSessionId']?.toString();
      final lastInteractionAt = DateTime.tryParse(
        json['lastInteractionAt']?.toString() ?? '',
      );
      if (sessions.isEmpty) {
        return null;
      }

      return CachedSessionListSnapshot(
        sessions: sessions,
        selectedSessionId:
            selectedSessionId == null ||
                !sessions.any((s) => s.id == selectedSessionId.trim())
            ? null
            : selectedSessionId.trim(),
        lastInteractionAt: lastInteractionAt,
      );
    } catch (_) {
      await preferences.remove(key);
      return null;
    }
  }

  Future<void> saveCachedSessionList(
    AuthConfig config, {
    String? namespaceId,
    required List<RemoteSessionModel> sessions,
    required String? selectedSessionId,
    required DateTime lastInteractionAt,
  }) async {
    final visibleSessions = sessions
        .where(
          (session) =>
              !session.isInternalManaged && session.id.trim().isNotEmpty,
        )
        .take(80)
        .toList();
    final preferences = await SharedPreferences.getInstance();
    final key = _sessionListCacheKey(config, namespaceId: namespaceId);
    if (visibleSessions.isEmpty) {
      await preferences.remove(key);
      return;
    }

    await preferences.setString(
      key,
      jsonEncode({
        'sessionListVersion': 2,
        'selectedSessionId':
            visibleSessions.any((s) => s.id == selectedSessionId)
            ? selectedSessionId
            : null,
        'lastInteractionAt': lastInteractionAt.toIso8601String(),
        'sessions': visibleSessions.map((session) => session.toJson()).toList(),
      }),
    );
  }

  Future<CachedRuntimeModelCatalog?> loadCachedRuntimeModelCatalogEntry(
    AuthConfig config,
  ) async {
    final preferences = await SharedPreferences.getInstance();
    final key = _runtimeModelCatalogCacheKey(config);
    final raw = preferences.getString(key);
    if (raw == null || raw.isEmpty) {
      return null;
    }
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map) {
        await preferences.remove(key);
        return null;
      }
      final map = decoded.cast<String, dynamic>();
      final catalog = RuntimeModelCatalogModel.fromJson(map);
      if (catalog.providers.isEmpty) {
        return null;
      }
      final rawCachedAt = map['cachedAt'];
      final cachedAt = rawCachedAt is String
          ? DateTime.tryParse(rawCachedAt)
          : null;
      return CachedRuntimeModelCatalog(catalog: catalog, cachedAt: cachedAt);
    } catch (_) {
      await preferences.remove(key);
      return null;
    }
  }

  Future<RuntimeModelCatalogModel?> loadCachedRuntimeModelCatalog(
    AuthConfig config,
  ) async {
    return (await loadCachedRuntimeModelCatalogEntry(config))?.catalog;
  }

  Future<void> saveCachedRuntimeModelCatalog(
    AuthConfig config,
    RuntimeModelCatalogModel catalog, {
    DateTime? cachedAt,
  }) async {
    final preferences = await SharedPreferences.getInstance();
    final key = _runtimeModelCatalogCacheKey(config);
    if (catalog.providers.isEmpty) {
      await preferences.remove(key);
      return;
    }
    final payload = <String, dynamic>{
      ...catalog.toJson(),
      'cachedAt': (cachedAt ?? DateTime.now()).toUtc().toIso8601String(),
    };
    await preferences.setString(key, jsonEncode(payload));
  }

  Future<void> clearCachedRuntimeModelCatalog(AuthConfig config) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.remove(_runtimeModelCatalogCacheKey(config));
  }

  /// 按空间读取上次停留的主对话视图（会话 / 智能体 / 协作群），不设过期时间。
  Future<LastActiveMainTarget?> loadLastActiveMainTarget(
    String namespaceId,
  ) async {
    final normalizedNamespaceId = namespaceId.trim();
    if (normalizedNamespaceId.isEmpty) return null;
    final preferences = await SharedPreferences.getInstance();
    final key = _lastActiveMainTargetKey(normalizedNamespaceId);
    final raw = preferences.getString(key);
    if (raw == null || raw.trim().isEmpty) {
      return null;
    }
    try {
      final decoded = jsonDecode(raw);
      final target = LastActiveMainTarget.tryFromJson(decoded);
      if (target == null) {
        await preferences.remove(key);
        return null;
      }
      return target;
    } catch (_) {
      await preferences.remove(key);
      return null;
    }
  }

  /// 按空间持久化最近停留的主对话视图及快照。
  Future<void> saveLastActiveMainTarget(
    String namespaceId,
    LastActiveMainTarget target,
  ) async {
    final normalizedNamespaceId = namespaceId.trim();
    final normalizedTargetId = target.targetId.trim();
    if (normalizedNamespaceId.isEmpty || normalizedTargetId.isEmpty) {
      return;
    }
    try {
      final preferences = await SharedPreferences.getInstance();
      await preferences.setString(
        _lastActiveMainTargetKey(normalizedNamespaceId),
        jsonEncode(target.toJson()),
      );
    } catch (_) {
      // 视图记忆写入失败不影响当前切换操作。
    }
  }

  Future<void> clearLastActiveMainTarget(String namespaceId) async {
    final normalizedNamespaceId = namespaceId.trim();
    if (normalizedNamespaceId.isEmpty) return;
    final preferences = await SharedPreferences.getInstance();
    await preferences.remove(_lastActiveMainTargetKey(normalizedNamespaceId));
  }

  /// 仅当存储中的目标仍为同一失效对象时清理，避免并发误清用户刚切换的新视图。
  Future<void> clearLastActiveMainTargetIfMatching(
    String namespaceId, {
    required LastActiveMainTargetKind kind,
    required String targetId,
  }) async {
    final current = await loadLastActiveMainTarget(namespaceId);
    if (current != null && current.matches(kind, targetId)) {
      await clearLastActiveMainTarget(namespaceId);
    }
  }

  Future<void> clearNamespaceLaunchState(String namespaceId) async {
    final normalizedNamespaceId = namespaceId.trim();
    if (normalizedNamespaceId.isEmpty) return;
    final preferences = await SharedPreferences.getInstance();
    await preferences.remove(_lastActiveMainTargetKey(normalizedNamespaceId));
    await preferences.remove(
      _namespaceSessionListCacheKey(normalizedNamespaceId),
    );
  }

  String _sessionListCacheKey(AuthConfig config, {String? namespaceId}) {
    // 同一台手机可能切换多个 Gateway 或账号，会话缓存必须按连接身份隔离。
    final normalizedNamespaceId = namespaceId?.trim();
    if (normalizedNamespaceId != null && normalizedNamespaceId.isNotEmpty) {
      return _namespaceSessionListCacheKey(normalizedNamespaceId);
    }
    final identity =
        '${GatewayEndpoint.normalizeBaseUrl(config.baseUrl)}|${config.username}';
    return '$_sessionListCachePrefix:${base64Url.encode(utf8.encode(identity))}';
  }

  String _namespaceSessionListCacheKey(String namespaceId) {
    final identity = 'namespace:${namespaceId.trim()}';
    return '$_sessionListCachePrefix:${base64Url.encode(utf8.encode(identity))}';
  }

  String _lastActiveMainTargetKey(String namespaceId) {
    final identity = 'namespace:${namespaceId.trim()}';
    return '$_lastActiveMainTargetPrefix:${base64Url.encode(utf8.encode(identity))}';
  }

  String _runtimeModelCatalogCacheKey(AuthConfig config) {
    final identity =
        '${GatewayEndpoint.normalizeBaseUrl(config.baseUrl)}|${config.username}';
    return '$_runtimeModelCatalogCachePrefix:${base64Url.encode(utf8.encode(identity))}';
  }
}
