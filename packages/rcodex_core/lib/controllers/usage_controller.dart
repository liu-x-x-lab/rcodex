import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/token_usage_dashboard.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import 'controller_types.dart';

class UsageState {
  const UsageState({
    this.period = TokenUsagePeriod.today,
    this.dashboard,
    this.loading = false,
    this.refreshingPricing = false,
    this.error,
  });

  final TokenUsagePeriod period;
  final TokenUsageDashboardModel? dashboard;
  final bool loading;
  final bool refreshingPricing;
  final Object? error;

  UsageState copyWith({
    TokenUsagePeriod? period,
    Object? dashboard = _unchanged,
    bool? loading,
    bool? refreshingPricing,
    Object? error = _unchanged,
  }) {
    return UsageState(
      period: period ?? this.period,
      dashboard: identical(dashboard, _unchanged)
          ? this.dashboard
          : dashboard as TokenUsageDashboardModel?,
      loading: loading ?? this.loading,
      refreshingPricing: refreshingPricing ?? this.refreshingPricing,
      error: identical(error, _unchanged) ? this.error : error,
    );
  }
}

final class UsageController {
  UsageController({
    required this.api,
    required this.config,
    this.cacheCapacity = 3,
    this.onChanged,
  }) : assert(cacheCapacity > 0 && cacheCapacity <= 3);

  final GatewayApi api;
  final AuthConfig config;
  final int cacheCapacity;
  final CoreStateListener<UsageState>? onChanged;

  final Map<TokenUsagePeriod, TokenUsageDashboardModel> _cache = {};
  UsageState _state = const UsageState();
  int _generation = 0;
  bool _disposed = false;

  UsageState get state => _state;

  TokenUsageDashboardModel? cached(TokenUsagePeriod period) => _cache[period];

  Map<TokenUsagePeriod, TokenUsageDashboardModel> get cachedDashboards =>
      Map.unmodifiable(_cache);

  Future<TokenUsageDashboardModel> load(
    TokenUsagePeriod period, {
    bool forceRefresh = false,
  }) async {
    // 即使命中缓存也要推进代际，避免此前发出的慢请求完成后覆写当前页面。
    final generation = ++_generation;
    final cachedValue = _cache[period];
    if (!forceRefresh && cachedValue != null) {
      if (!_disposed) {
        _setState(
          _state.copyWith(
            period: period,
            dashboard: cachedValue,
            loading: false,
            error: null,
          ),
        );
      }
      return cachedValue;
    }

    _setState(_state.copyWith(period: period, loading: true, error: null));
    try {
      final result = await api.fetchTokenUsageDashboard(config, period);
      // 缓存键使用发起请求时的周期，不能按完成时的当前周期回写。
      _putCache(period, result);
      if (_isCurrent(generation)) {
        _setState(
          _state.copyWith(period: period, dashboard: result, loading: false),
        );
      }
      return result;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loading: false, error: error));
      }
      rethrow;
    }
  }

  Future<int> refreshPricing() async {
    final generation = ++_generation;
    _setState(_state.copyWith(refreshingPricing: true, error: null));
    try {
      final count = await api.refreshUsagePricing(config);
      _cache.clear();
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(dashboard: null, refreshingPricing: false));
      }
      return count;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(refreshingPricing: false, error: error));
      }
      rethrow;
    }
  }

  void clearCache() {
    _cache.clear();
    if (!_disposed) _setState(_state.copyWith(dashboard: null));
  }

  void dispose() {
    _disposed = true;
    _generation += 1;
    _cache.clear();
  }

  void _putCache(TokenUsagePeriod period, TokenUsageDashboardModel dashboard) {
    if (_cache.length >= cacheCapacity && !_cache.containsKey(period)) {
      _cache.remove(_cache.keys.first);
    }
    _cache[period] = dashboard;
  }

  bool _isCurrent(int generation) => !_disposed && generation == _generation;

  void _setState(UsageState next) {
    if (_disposed) return;
    _state = next;
    onChanged?.call(next);
  }
}

const Object _unchanged = Object();
