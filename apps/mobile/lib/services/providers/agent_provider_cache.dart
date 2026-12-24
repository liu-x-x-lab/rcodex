part of '../agent_provider_repository.dart';

class _ProviderCacheEntry {
  const _ProviderCacheEntry({required this.providers, required this.loadedAt});

  final List<AgentProviderConfigModel> providers;
  final DateTime loadedAt;
}

class _ModelCatalogCacheEntry {
  const _ModelCatalogCacheEntry({
    required this.catalog,
    required this.loadedAt,
  });

  final RuntimeModelCatalogModel catalog;
  final DateTime loadedAt;
}

extension on AgentProviderRepository {
  void _upsert(
    String namespaceId,
    AuthConfig config,
    AgentProviderConfigModel provider, {
    bool append = false,
  }) {
    final key = _key(namespaceId, config);
    final cached = _cache[key];
    if (cached == null) {
      return;
    }
    final existingIndex = cached.providers.indexWhere(
      (item) => item.id == provider.id,
    );
    if (existingIndex < 0 && !append) {
      // 缓存可能来自旧列表，未知单项不能让缓存变成不完整的权威列表。
      _cache.remove(key);
      return;
    }
    final providers = [...cached.providers];
    if (existingIndex >= 0) {
      providers[existingIndex] = provider;
    } else {
      providers.add(provider);
    }
    _cache[key] = _ProviderCacheEntry(
      providers: _normalizeProviders(providers),
      loadedAt: _now(),
    );
  }

  List<AgentProviderConfigModel> _normalizeProviders(
    List<AgentProviderConfigModel> providers,
  ) {
    final byId = <String, AgentProviderConfigModel>{};
    for (final provider in providers) {
      byId[provider.id] = provider;
      if (byId.length >= AgentProviderRepository.maxProviders) {
        break;
      }
    }
    final normalized = byId.values.toList()
      ..sort((left, right) => left.order.compareTo(right.order));
    return List.unmodifiable(normalized);
  }

  String _key(String namespaceId, AuthConfig config) {
    final namespace = namespaceId.trim();
    final origin = GatewayEndpoint.normalizeBaseUrl(config.baseUrl);
    return '$namespace\u0000$origin';
  }

  String _modelCatalogKey(AuthConfig config) {
    final origin = GatewayEndpoint.normalizeBaseUrl(config.baseUrl);
    return '$origin\u0000${config.username}';
  }
}
