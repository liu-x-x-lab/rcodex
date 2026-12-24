import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:shared_preferences/shared_preferences.dart';

import '../di/service_registry.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_namespace.dart';
import 'apns_push_service.dart';
import 'local_storage_service.dart';

class GatewayNamespaceValidationException implements Exception {
  const GatewayNamespaceValidationException(this.message);

  final String message;

  @override
  String toString() => message;
}

class GatewayNamespaceRepository {
  GatewayNamespaceRepository({
    this.apnsPush,
    LocalStorageService? localStorageService,
    String Function()? idFactory,
    Future<void> Function(String namespaceId)? clearNamespaceImageCache,
    Future<void> Function(String namespaceId)? clearNamespaceAttachmentCache,
  }) : _localStorageService = localStorageService ?? LocalStorageService(),
       _idFactory = idFactory ?? _createNamespaceId,
       _clearNamespaceAttachmentCache =
           clearNamespaceAttachmentCache ??
           ServiceRegistry.attachmentFileCache.clearNamespace,
       _clearNamespaceImageCache =
           clearNamespaceImageCache ??
           ServiceRegistry.generatedImageCache.clearNamespace;

  final Future<void> Function(String) _clearNamespaceAttachmentCache;
  final ApnsPushService? apnsPush;
  static const maxNamespaces = 20;
  static const _namespacesKey = 'gateway_namespaces_v1';
  static const _activeIdKey = 'active_gateway_namespace_id_v1';
  static const _storageVersion = 1;

  final LocalStorageService _localStorageService;
  final String Function() _idFactory;
  final Future<void> Function(String namespaceId) _clearNamespaceImageCache;

  Future<String> validateName(String name, {String? excludeNamespaceId}) async {
    final state = await load();
    final normalizedName = _normalizeName(name);
    _assertUniqueName(
      state.namespaces.where((item) => item.id != excludeNamespaceId),
      normalizedName,
    );
    return normalizedName;
  }

  Future<GatewayNamespaceState> load() async {
    final preferences = await SharedPreferences.getInstance();
    final stored = _readStoredState(preferences);
    if (stored.namespaces.isNotEmpty) {
      final activeId = stored.active?.id ?? stored.namespaces.first.id;
      final normalized = GatewayNamespaceState(
        namespaces: stored.namespaces,
        activeId: activeId,
      );
      if (activeId != stored.activeId) {
        await _writeState(normalized);
      }
      return normalized;
    }

    final legacyConfig = await _localStorageService.loadAuthConfig();
    if (legacyConfig == null) {
      await preferences.remove(_activeIdKey);
      return const GatewayNamespaceState(namespaces: [], activeId: null);
    }

    final migrated = GatewayNamespace(
      id: _nextUniqueId(const []),
      name: AppText.current('默认空间'),
      config: legacyConfig,
    );
    final state = GatewayNamespaceState(
      namespaces: [migrated],
      activeId: migrated.id,
    );
    await _writeState(state);
    return state;
  }

  Future<GatewayNamespace> createInitial(
    AuthConfig config, {
    String? name,
  }) async {
    final state = await load();
    final active = state.active;
    if (active != null) {
      return active;
    }
    final normalizedName = _normalizeName(name ?? AppText.current('默认空间'));
    final namespace = GatewayNamespace(
      id: _nextUniqueId(const []),
      name: normalizedName,
      config: config,
    );
    await _writeState(
      GatewayNamespaceState(namespaces: [namespace], activeId: namespace.id),
    );
    return namespace;
  }

  Future<GatewayNamespace> addAndActivate({
    required String name,
    required AuthConfig config,
  }) async {
    final state = await load();
    if (state.namespaces.length >= maxNamespaces) {
      throw GatewayNamespaceValidationException(
        AppText.current('最多可以保存 20 个空间。'),
      );
    }
    final normalizedName = _normalizeName(name);
    _assertUniqueName(state.namespaces, normalizedName);
    final namespace = GatewayNamespace(
      id: _nextUniqueId(state.namespaces),
      name: normalizedName,
      config: config,
    );
    await _writeState(
      GatewayNamespaceState(
        namespaces: [...state.namespaces, namespace],
        activeId: namespace.id,
      ),
    );
    return namespace;
  }

  Future<GatewayNamespace> updateActive({
    required String name,
    required AuthConfig config,
  }) async {
    final state = await load();
    final active = state.active;
    if (active == null) {
      throw GatewayNamespaceValidationException(AppText.current('当前没有可编辑的空间。'));
    }
    return _updateNamespace(state, active, name: name, config: config);
  }

  Future<GatewayNamespace> update(
    String namespaceId, {
    required String name,
    required AuthConfig config,
  }) async {
    final state = await load();
    final target = state.namespaces
        .where((item) => item.id == namespaceId)
        .firstOrNull;
    if (target == null) {
      throw GatewayNamespaceValidationException(AppText.current('找不到要编辑的空间。'));
    }
    return _updateNamespace(state, target, name: name, config: config);
  }

  Future<GatewayNamespace> _updateNamespace(
    GatewayNamespaceState state,
    GatewayNamespace target, {
    required String name,
    required AuthConfig config,
  }) async {
    final normalizedName = _normalizeName(name);
    _assertUniqueName(
      state.namespaces.where((item) => item.id != target.id),
      normalizedName,
    );
    final updated = target.copyWith(name: normalizedName, config: config);
    await _writeState(
      GatewayNamespaceState(
        namespaces: [
          for (final item in state.namespaces)
            if (item.id == target.id) updated else item,
        ],
        activeId: state.activeId,
      ),
      // 编辑非当前空间只保存该项，不刷新当前连接或系统小组件。
      syncActiveConfig: state.activeId == target.id,
    );
    return updated;
  }

  Future<GatewayNamespace> activate(String namespaceId) async {
    final state = await load();
    final namespace = state.namespaces
        .where((item) => item.id == namespaceId)
        .firstOrNull;
    if (namespace == null) {
      throw GatewayNamespaceValidationException(AppText.current('找不到要切换的空间。'));
    }
    await _writeState(
      GatewayNamespaceState(
        namespaces: state.namespaces,
        activeId: namespace.id,
      ),
    );
    return namespace;
  }

  Future<GatewayNamespace?> removeActive() async {
    final state = await load();
    final active = state.active;
    if (active == null) {
      return null;
    }
    return remove(active.id);
  }

  Future<GatewayNamespace?> remove(String namespaceId) async {
    final state = await load();
    final targetIndex = state.namespaces.indexWhere(
      (item) => item.id == namespaceId,
    );
    if (targetIndex < 0) {
      throw GatewayNamespaceValidationException(AppText.current('找不到要删除的空间。'));
    }
    final target = state.namespaces[targetIndex];
    final remaining = state.namespaces
        .where((item) => item.id != target.id)
        .toList(growable: false);
    if (remaining.isEmpty) {
      await _writeState(
        const GatewayNamespaceState(namespaces: [], activeId: null),
      );
      await _ignoreCacheClearFailure(
        () => _localStorageService.clearNamespaceLaunchState(target.id),
      );
      // 空间切换是用户关键路径，磁盘缓存目录删除采用后台尽力清理，避免大缓存阻塞界面。
      unawaited(_clearRemovedNamespaceCache(target.id));
      return null;
    }

    final deletingActive = state.active?.id == target.id;
    final next = deletingActive
        ? remaining[min(targetIndex, remaining.length - 1)]
        : state.active!;
    await _writeState(
      GatewayNamespaceState(namespaces: remaining, activeId: next.id),
    );
    await _ignoreCacheClearFailure(
      () => _localStorageService.clearNamespaceLaunchState(target.id),
    );
    unawaited(_clearRemovedNamespaceCache(target.id));
    return next;
  }

  Future<void> _clearRemovedNamespaceCache(String namespaceId) async {
    await Future.wait([
      _ignoreCacheClearFailure(() => _clearNamespaceImageCache(namespaceId)),
      _ignoreCacheClearFailure(
        () => _clearNamespaceAttachmentCache(namespaceId),
      ),
    ]);
  }

  Future<void> _ignoreCacheClearFailure(
    Future<void> Function() operation,
  ) async {
    try {
      await operation();
    } catch (_) {
      // 空间配置已删除，不因可重建缓存清理失败回滚用户操作。
    }
  }

  GatewayNamespaceState _readStoredState(SharedPreferences preferences) {
    final raw = preferences.getString(_namespacesKey);
    if (raw == null || raw.trim().isEmpty) {
      return const GatewayNamespaceState(namespaces: [], activeId: null);
    }
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map || decoded['version'] != _storageVersion) {
        return const GatewayNamespaceState(namespaces: [], activeId: null);
      }
      final items = decoded['items'];
      if (items is! List) {
        return const GatewayNamespaceState(namespaces: [], activeId: null);
      }

      final namespaces = <GatewayNamespace>[];
      final ids = <String>{};
      final names = <String>{};
      for (final rawItem in items) {
        if (namespaces.length >= maxNamespaces || rawItem is! Map) {
          continue;
        }
        try {
          final namespace = GatewayNamespace.fromJson(
            rawItem.cast<String, dynamic>(),
          );
          final normalizedName = _normalizeName(namespace.name);
          final nameKey = normalizedName.toLowerCase();
          if (!ids.add(namespace.id) || !names.add(nameKey)) {
            continue;
          }
          namespaces.add(namespace.copyWith(name: normalizedName));
        } catch (_) {
          // 单条记录损坏时只跳过该空间，避免清空其他有效登录信息。
        }
      }
      return GatewayNamespaceState(
        namespaces: List.unmodifiable(namespaces),
        activeId: preferences.getString(_activeIdKey),
      );
    } catch (_) {
      return const GatewayNamespaceState(namespaces: [], activeId: null);
    }
  }

  Future<void> _writeState(
    GatewayNamespaceState state, {
    bool syncActiveConfig = true,
  }) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString(
      _namespacesKey,
      jsonEncode({
        'version': _storageVersion,
        'items': state.namespaces.map((item) => item.toJson()).toList(),
      }),
    );
    await (apnsPush ?? ServiceRegistry.apnsPush).updateSpaces(state);
    if (!syncActiveConfig) {
      return;
    }
    final active = state.active;
    if (active == null) {
      await preferences.remove(_activeIdKey);
      await _localStorageService.clearAuthConfig();
      return;
    }
    await preferences.setString(_activeIdKey, active.id);
    await _localStorageService.saveAuthConfig(active.config);
  }

  String _normalizeName(String value) {
    final compact = value.replaceAll(RegExp(r'\s+'), ' ').trim();
    final normalized = String.fromCharCodes(compact.runes.take(40));
    if (normalized.isEmpty) {
      throw GatewayNamespaceValidationException(AppText.current('请填写空间名称。'));
    }
    return normalized;
  }

  void _assertUniqueName(
    Iterable<GatewayNamespace> namespaces,
    String normalizedName,
  ) {
    final key = normalizedName.toLowerCase();
    if (namespaces.any((item) => item.name.toLowerCase() == key)) {
      throw GatewayNamespaceValidationException(AppText.current('空间名称已存在。'));
    }
  }

  String _nextUniqueId(Iterable<GatewayNamespace> namespaces) {
    final ids = namespaces.map((item) => item.id).toSet();
    for (var attempt = 0; attempt < 10; attempt++) {
      final candidate = _idFactory().trim();
      if (candidate.isNotEmpty && !ids.contains(candidate)) {
        return candidate;
      }
    }
    throw GatewayNamespaceValidationException(AppText.current('暂时无法创建空间，请重试。'));
  }

  static String _createNamespaceId() {
    final random = Random.secure();
    final bytes = List<int>.generate(12, (_) => random.nextInt(256));
    final suffix = bytes
        .map((item) => item.toRadixString(16).padLeft(2, '0'))
        .join();
    return 'space-$suffix';
  }
}

extension _FirstOrNullExtension<T> on Iterable<T> {
  T? get firstOrNull {
    final iterator = this.iterator;
    if (!iterator.moveNext()) {
      return null;
    }
    return iterator.current;
  }
}
