import '../models/auth_config.dart';
import '../models/token_usage_dashboard.dart';
import 'gateway_api.dart';

class TokenUsageDashboardService {
  TokenUsageDashboardService({GatewayApi? api})
    : _api = api ?? const GatewayApi();

  final GatewayApi _api;
  static const cacheDuration = Duration(seconds: 60);
  final Map<String, _CachedUsage> _cache = {};

  // 只允许同一查询最后发出的请求回填；刷新定价时已有请求全部失效。
  final _pending = <String, Object>{};
  _CachedUsage? _touch(String key) {
    final entry = _cache.remove(key);
    if (entry != null) _cache[key] = entry;
    return entry;
  }

  TokenUsageDashboardModel? peek(
    String namespaceId,
    AuthConfig config,
    TokenUsagePeriod period, {
    String? selectedDate,
  }) {
    return _touch(_key(namespaceId, config, period, selectedDate))?.value;
  }

  Future<TokenUsageDashboardModel> load(
    String namespaceId,
    AuthConfig config,
    TokenUsagePeriod period, {
    bool forceRefresh = false,
    String? selectedDate,
  }) async {
    final key = _key(namespaceId, config, period, selectedDate);
    final cached = _touch(key);
    if (!forceRefresh &&
        cached != null &&
        DateTime.now().difference(cached.loadedAt) < cacheDuration) {
      return cached.value;
    }
    final ticket = _pending[key] = Object();
    try {
      final value = await _api.fetchTokenUsageDashboard(
        config,
        period,
        selectedDate: selectedDate,
      );
      if (_pending[key] == ticket && !value.isPeriodFallback) {
        _cache.remove(key);
        _cache[key] = _CachedUsage(value: value, loadedAt: DateTime.now());
        if (_cache.length > 24) _cache.remove(_cache.keys.first);
      }
      return value;
    } finally {
      if (_pending[key] == ticket) _pending.remove(key);
    }
  }

  Future<int> refreshPricing(AuthConfig config) async {
    final count = await _api.refreshUsagePricing(config);
    _pending.clear();
    _cache.clear();
    return count;
  }

  String _key(
    String namespaceId,
    AuthConfig config,
    TokenUsagePeriod period,
    String? selectedDate,
  ) {
    final normalizedNamespaceId = namespaceId.trim();
    final identity = normalizedNamespaceId.isEmpty
        ? '${config.baseUrl}|${config.username}'
        : normalizedNamespaceId;
    final suffix = period == TokenUsagePeriod.date
        ? '|${selectedDate ?? ''}'
        : '';
    return '$identity|${period.apiValue}$suffix';
  }
}

class _CachedUsage {
  const _CachedUsage({required this.value, required this.loadedAt});
  final TokenUsageDashboardModel value;
  final DateTime loadedAt;
}
