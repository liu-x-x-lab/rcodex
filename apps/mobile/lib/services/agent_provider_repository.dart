import 'dart:async' show unawaited;

import '../models/agent_provider_config.dart';
import '../models/auth_config.dart';
import '../models/provider_quota_summary.dart';
import '../models/runtime_model_catalog.dart';
import '../models/pi_model_metadata.dart';
import 'gateway_api.dart';
import 'gateway_api_exception.dart';
import 'gateway_endpoint.dart';
import 'local_storage_service.dart';
import 'providers/agent_provider_cache_models.dart';
export 'providers/agent_provider_cache_models.dart';

part 'providers/agent_provider_accounts.dart';
part 'providers/agent_provider_cache.dart';

class AgentProviderRepository with _ProviderAccounts {
  RuntimeModelCatalogModel? peekModelCatalog(
    AuthConfig config, {
    bool freshOnly = false,
  }) {
    final entry = _modelCatalogCache[_modelCatalogKey(config)];
    if (entry == null ||
        (freshOnly && _now().difference(entry.loadedAt) >= cacheDuration)) {
      return null;
    }
    return entry.catalog;
  }

  Future<RuntimeModelCatalogModel> loadModelCatalog(
    AuthConfig config, {
    bool forceRefresh = false,
  }) async {
    final key = _modelCatalogKey(config);
    final pendingClear = _pendingModelCatalogDiskClear[key];
    if (pendingClear != null) {
      await pendingClear;
    }
    final readEpoch = _modelCatalogEpoch[key] ?? 0;

    if (!forceRefresh) {
      final memory = _modelCatalogCache[key];
      if (memory != null &&
          _now().difference(memory.loadedAt) < cacheDuration) {
        return memory.catalog;
      }
      final diskEntry = await _storage.loadCachedRuntimeModelCatalogEntry(
        config,
      );
      if ((_modelCatalogEpoch[key] ?? 0) == readEpoch &&
          diskEntry != null &&
          diskEntry.cachedAt != null &&
          _now().difference(diskEntry.cachedAt!) < cacheDuration) {
        _modelCatalogCache[key] = _ModelCatalogCacheEntry(
          catalog: diskEntry.catalog,
          loadedAt: diskEntry.cachedAt!,
        );
        return diskEntry.catalog;
      }
    }

    final pending = _modelCatalogInFlight[key];
    if (pending != null) {
      return pending;
    }

    final requestEpoch = _modelCatalogEpoch[key] ?? 0;
    late final Future<RuntimeModelCatalogModel> request;
    request = _api
        .fetchRuntimeModels(config)
        .then((catalog) async {
          if ((_modelCatalogEpoch[key] ?? 0) != requestEpoch) {
            return loadModelCatalog(config, forceRefresh: true);
          }
          final loadedAt = _now();
          _modelCatalogCache[key] = _ModelCatalogCacheEntry(
            catalog: catalog,
            loadedAt: loadedAt,
          );
          final pendingDisk = _pendingModelCatalogDiskClear[key];
          if (pendingDisk != null) {
            await pendingDisk;
          }
          if ((_modelCatalogEpoch[key] ?? 0) == requestEpoch) {
            try {
              await _storage.saveCachedRuntimeModelCatalog(
                config,
                catalog,
                cachedAt: loadedAt,
              );
            } catch (_) {
              // 持久化缓存写入失败不阻断实时模型列表返回。
            }
          }
          return catalog;
        })
        .whenComplete(() {
          if (identical(_modelCatalogInFlight[key], request)) {
            _modelCatalogInFlight.remove(key);
          }
        });
    _modelCatalogInFlight[key] = request;
    return request;
  }

  Future<PiModelMetadata> lookupPiModelMetadata(
    AuthConfig config, {
    required String modelId,
    required String modelProvider,
    String? baseUrl,
  }) => _api.fetchPiModelMetadata(
    config,
    modelId: modelId,
    modelProvider: modelProvider,
    baseUrl: baseUrl,
  );
  AgentProviderRepository({
    GatewayApi? api,
    LocalStorageService? storage,
    DateTime Function()? now,
  }) : _api = api ?? const GatewayApi(),
       _storage = storage ?? LocalStorageService(),
       _now = now ?? DateTime.now;

  static const cacheDuration = Duration(seconds: 30);
  // 与 Gateway 配置上限一致，旧满额列表追加官方项后也不能截断。
  static const maxProviders = maxAgentProviderConfigs;

  @override
  final GatewayApi _api;
  final LocalStorageService _storage;
  final DateTime Function() _now;
  final Map<String, _ProviderCacheEntry> _cache = {};
  final Map<String, Future<List<AgentProviderConfigModel>>> _inFlight = {};
  final Map<String, _ModelCatalogCacheEntry> _modelCatalogCache = {};
  final Map<String, Future<RuntimeModelCatalogModel>> _modelCatalogInFlight =
      {};
  final Map<String, int> _modelCatalogEpoch = {};
  final Map<String, Future<void>> _pendingModelCatalogDiskClear = {};

  List<AgentProviderConfigModel>? peek(
    String namespaceId,
    AuthConfig config, {
    bool freshOnly = false,
  }) {
    final cached = _cache[_key(namespaceId, config)];
    if (cached == null ||
        (freshOnly && _now().difference(cached.loadedAt) >= cacheDuration)) {
      return null;
    }
    return cached.providers;
  }

  Future<List<AgentProviderConfigModel>> load(
    String namespaceId,
    AuthConfig config, {
    bool forceRefresh = false,
  }) {
    final key = _key(namespaceId, config);
    final cached = _cache[key];
    if (!forceRefresh &&
        cached != null &&
        _now().difference(cached.loadedAt) < cacheDuration) {
      return Future.value(cached.providers);
    }

    final pending = _inFlight[key];
    if (pending != null) {
      return pending;
    }

    late final Future<List<AgentProviderConfigModel>> request;
    request = _api
        .fetchProviders(config)
        .then(_normalizeProviders)
        .then((providers) {
          _cache[key] = _ProviderCacheEntry(
            providers: providers,
            loadedAt: _now(),
          );
          return providers;
        })
        .whenComplete(() {
          if (identical(_inFlight[key], request)) {
            _inFlight.remove(key);
          }
        });
    _inFlight[key] = request;
    return request;
  }

  Future<AgentProviderBindingResult> loadBinding(
    String namespaceId,
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) async {
    final normalizedId = providerId.trim();
    final providers = await load(
      namespaceId,
      config,
      forceRefresh: forceRefresh,
    );
    // Provider 总量已限制为 65，这里只在打开详情或前台恢复时做一次有界扫描。
    for (final provider in providers) {
      if (provider.id != normalizedId) {
        continue;
      }
      return AgentProviderBindingResult(
        state: provider.enabled
            ? AgentProviderBindingState.available
            : AgentProviderBindingState.disabled,
        provider: provider,
      );
    }
    return const AgentProviderBindingResult(
      state: AgentProviderBindingState.missing,
    );
  }

  Future<AgentProviderConfigModel> create(
    String namespaceId,
    AuthConfig config,
    AgentProviderConfigDraft draft,
  ) async {
    final provider = await _api.createProvider(config, draft);
    _upsert(namespaceId, config, provider, append: true);
    invalidateModelCatalog(config);
    return provider;
  }

  Future<AgentProviderConfigModel> update(
    String namespaceId,
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) async {
    final provider = await _api.updateProvider(config, providerId, draft);
    _upsert(namespaceId, config, provider);
    invalidateModelCatalog(config);
    return provider;
  }

  Future<ProviderTestResultModel> test(
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) {
    return _api.testProvider(config, providerId, draft);
  }

  Future<AgentProviderConfigModel> refreshModels(
    String namespaceId,
    AuthConfig config,
    String providerId,
  ) async {
    final provider = await _api.refreshProviderModels(config, providerId);
    _upsert(namespaceId, config, provider);
    invalidateModelCatalog(config);
    return provider;
  }

  Future<void> delete(
    String namespaceId,
    AuthConfig config,
    String providerId,
  ) async {
    await _api.deleteProvider(config, providerId);
    invalidateModelCatalog(config);
    final key = _key(namespaceId, config);
    final cached = _cache[key];
    if (cached == null) {
      return;
    }
    _cache[key] = _ProviderCacheEntry(
      providers: List.unmodifiable(
        cached.providers.where((item) => item.id != providerId),
      ),
      loadedAt: _now(),
    );
  }

  void invalidateModelCatalog(AuthConfig config) {
    final key = _modelCatalogKey(config);
    _modelCatalogEpoch[key] = (_modelCatalogEpoch[key] ?? 0) + 1;
    _modelCatalogCache.remove(key);
    _modelCatalogInFlight.remove(key);
    late final Future<void> clearFuture;
    clearFuture = _storage
        .clearCachedRuntimeModelCatalog(config)
        .catchError((_) {})
        .whenComplete(() {
          if (identical(_pendingModelCatalogDiskClear[key], clearFuture)) {
            _pendingModelCatalogDiskClear.remove(key);
          }
        });
    _pendingModelCatalogDiskClear[key] = clearFuture;
    unawaited(clearFuture);
  }

  void invalidate(String namespaceId, AuthConfig config) {
    _cache.remove(_key(namespaceId, config));
    invalidateModelCatalog(config);
  }
}
