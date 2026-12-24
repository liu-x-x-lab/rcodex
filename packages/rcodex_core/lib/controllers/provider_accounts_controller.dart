import 'package:rcodex_protocol/models/agent_provider_config.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/provider_account.dart';
import 'package:rcodex_protocol/models/provider_quota_summary.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import 'controller_types.dart';

enum ProviderAccountKind {
  codex('codex'),
  antigravity('antigravity');

  const ProviderAccountKind(this.wireValue);

  final String wireValue;
}

class ProviderAccountsState {
  const ProviderAccountsState({
    this.providers = const [],
    this.providerId,
    this.kind = ProviderAccountKind.codex,
    this.account,
    this.quota,
    this.loading = false,
    this.mutating = false,
    this.error,
  });

  final List<AgentProviderConfigModel> providers;
  final String? providerId;
  final ProviderAccountKind kind;
  final ProviderAccountStateModel? account;
  final ProviderQuotaSummaryModel? quota;
  final bool loading;
  final bool mutating;
  final Object? error;

  ProviderAccountsState copyWith({
    List<AgentProviderConfigModel>? providers,
    Object? providerId = _unchanged,
    ProviderAccountKind? kind,
    Object? account = _unchanged,
    Object? quota = _unchanged,
    bool? loading,
    bool? mutating,
    Object? error = _unchanged,
  }) {
    return ProviderAccountsState(
      providers: providers ?? this.providers,
      providerId: identical(providerId, _unchanged)
          ? this.providerId
          : providerId as String?,
      kind: kind ?? this.kind,
      account: identical(account, _unchanged)
          ? this.account
          : account as ProviderAccountStateModel?,
      quota: identical(quota, _unchanged)
          ? this.quota
          : quota as ProviderQuotaSummaryModel?,
      loading: loading ?? this.loading,
      mutating: mutating ?? this.mutating,
      error: identical(error, _unchanged) ? this.error : error,
    );
  }
}

final class ProviderAccountsController {
  ProviderAccountsController({
    required this.api,
    required this.config,
    this.onChanged,
  });

  final GatewayApi api;
  final AuthConfig config;
  final CoreStateListener<ProviderAccountsState>? onChanged;

  ProviderAccountsState _state = const ProviderAccountsState();
  int _generation = 0;
  bool _disposed = false;

  ProviderAccountsState get state => _state;

  Future<List<AgentProviderConfigModel>> loadProviders() async {
    final generation = ++_generation;
    _setState(_state.copyWith(loading: true, error: null));
    try {
      final providers = await api.fetchProviders(config);
      if (_isCurrent(generation)) {
        _setState(
          _state.copyWith(
            providers: List.unmodifiable(providers),
            loading: false,
          ),
        );
      }
      return providers;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loading: false, error: error));
      }
      rethrow;
    }
  }

  Future<ProviderAccountStateModel> load({
    required String providerId,
    ProviderAccountKind kind = ProviderAccountKind.codex,
    bool refreshQuota = false,
  }) async {
    final normalizedId = providerId.trim();
    if (normalizedId.isEmpty)
      throw ArgumentError.value(providerId, 'providerId');
    final generation = ++_generation;
    _setState(
      _state.copyWith(
        providerId: normalizedId,
        kind: kind,
        loading: true,
        error: null,
      ),
    );
    try {
      final account = await _fetchAccount(
        normalizedId,
        kind,
        refresh: refreshQuota,
      );
      ProviderQuotaSummaryModel? quota = _state.quota;
      try {
        quota = await api.fetchProviderQuotaSummary(
          config,
          refresh: refreshQuota,
        );
      } catch (_) {
        // 账号登录状态仍然可用；额度接口在旧 Gateway 上可能不存在。
      }
      if (_isCurrent(generation)) {
        _setState(
          _state.copyWith(account: account, quota: quota, loading: false),
        );
      }
      return account;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loading: false, error: error));
      }
      rethrow;
    }
  }

  Future<ProviderQuotaSummaryModel> loadQuota({bool refresh = false}) async {
    final generation = ++_generation;
    _setState(_state.copyWith(loading: true, error: null));
    try {
      final quota = await api.fetchProviderQuotaSummary(
        config,
        refresh: refresh,
      );
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(quota: quota, loading: false));
      }
      return quota;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loading: false, error: error));
      }
      rethrow;
    }
  }

  Future<ProviderAccountStateModel> startCodexLogin(String providerId) =>
      _mutate(
        providerId,
        ProviderAccountKind.codex,
        () => api.startOfficialCodexLogin(config, providerId),
      );

  Future<ProviderAccountStateModel> cancelCodexLogin(
    String providerId,
    String loginId,
  ) async {
    await _mutateRaw(providerId, ProviderAccountKind.codex, () async {
      await api.cancelOfficialCodexLogin(config, providerId, loginId);
      return <String, dynamic>{};
    }, reloadAfter: true);
    return state.account ??
        await load(providerId: providerId, kind: ProviderAccountKind.codex);
  }

  Future<ProviderAccountStateModel> logoutCodex(String providerId) async {
    await _mutateRaw(providerId, ProviderAccountKind.codex, () async {
      await api.logoutOfficialCodex(config, providerId);
      return <String, dynamic>{};
    }, reloadAfter: true);
    return state.account ??
        await load(providerId: providerId, kind: ProviderAccountKind.codex);
  }

  Future<ProviderAccountStateModel> startAntigravityLogin(
    String providerId, {
    String mode = 'active',
    String? accountId,
    String? accountLabel,
  }) => _mutate(
    providerId,
    ProviderAccountKind.antigravity,
    () => api.startAntigravityLogin(
      config,
      providerId,
      mode: mode,
      accountId: accountId,
      accountLabel: accountLabel,
    ),
  );

  Future<ProviderAccountStateModel> submitAntigravityLoginCode(
    String providerId,
    String loginId,
    String code, {
    String? accountLabel,
  }) => _mutate(
    providerId,
    ProviderAccountKind.antigravity,
    () => api.submitAntigravityLoginCode(
      config,
      providerId,
      loginId,
      code,
      accountLabel: accountLabel,
    ),
  );

  Future<ProviderAccountStateModel> cancelAntigravityLogin(
    String providerId, {
    String? loginId,
  }) async {
    await _mutateRaw(providerId, ProviderAccountKind.antigravity, () async {
      await api.cancelAntigravityLogin(config, providerId, loginId: loginId);
      return <String, dynamic>{};
    }, reloadAfter: true);
    return state.account ??
        await load(
          providerId: providerId,
          kind: ProviderAccountKind.antigravity,
        );
  }

  Future<ProviderAccountStateModel> logoutAntigravity(
    String providerId, {
    String? accountId,
  }) async {
    await _mutateRaw(providerId, ProviderAccountKind.antigravity, () async {
      await api.logoutAntigravityAccount(
        config,
        providerId,
        accountId: accountId,
      );
      return <String, dynamic>{};
    }, reloadAfter: true);
    return state.account ??
        await load(
          providerId: providerId,
          kind: ProviderAccountKind.antigravity,
        );
  }

  Future<ProviderAccountStateModel> switchAntigravity(
    String providerId,
    String accountId,
  ) => _mutate(
    providerId,
    ProviderAccountKind.antigravity,
    () => api.switchAntigravityAccount(config, providerId, accountId),
  );

  Future<ProviderAccountStateModel> removeAntigravity(
    String providerId,
    String accountId,
  ) => _mutate(
    providerId,
    ProviderAccountKind.antigravity,
    () => api.removeAntigravityAccount(config, providerId, accountId),
  );

  Future<ProviderAccountStateModel> updateAntigravityLabel(
    String providerId,
    String accountLabel, {
    String? accountId,
  }) => _mutate(
    providerId,
    ProviderAccountKind.antigravity,
    () => api.updateAntigravityAccountLabel(
      config,
      providerId,
      accountLabel,
      accountId: accountId,
    ),
  );

  Future<ProviderAccountStateModel> refreshAntigravityQuotas(
    String providerId, {
    String? accountId,
  }) => _mutate(
    providerId,
    ProviderAccountKind.antigravity,
    () =>
        api.refreshAntigravityQuotas(config, providerId, accountId: accountId),
  );

  void dispose() {
    _disposed = true;
    _generation += 1;
  }

  Future<ProviderAccountStateModel> _mutate(
    String providerId,
    ProviderAccountKind kind,
    Future<Map<String, dynamic>> Function() action,
  ) async {
    final raw = await _mutateRaw(providerId, kind, action);
    return raw;
  }

  Future<ProviderAccountStateModel> _mutateRaw(
    String providerId,
    ProviderAccountKind kind,
    Future<Map<String, dynamic>> Function() action, {
    bool reloadAfter = false,
  }) async {
    final generation = ++_generation;
    _setState(
      _state.copyWith(
        providerId: providerId,
        kind: kind,
        mutating: true,
        error: null,
      ),
    );
    try {
      final raw = await action();
      if (reloadAfter) {
        final next = await _fetchAccount(providerId, kind);
        if (_isCurrent(generation)) {
          _setState(_state.copyWith(account: next, mutating: false));
        }
        return next;
      }
      final next = ProviderAccountStateModel.fromJson(
        raw,
        providerId: providerId,
        kind: kind.wireValue,
      );
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(account: next, mutating: false));
      }
      return next;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(mutating: false, error: error));
      }
      rethrow;
    }
  }

  Future<ProviderAccountStateModel> _fetchAccount(
    String providerId,
    ProviderAccountKind kind, {
    bool refresh = false,
  }) async {
    final raw = switch (kind) {
      ProviderAccountKind.codex => await api.fetchOfficialCodexAccount(
        config,
        providerId,
      ),
      ProviderAccountKind.antigravity => await api.fetchAntigravityAccount(
        config,
        providerId,
        forceRefresh: refresh,
      ),
    };
    return ProviderAccountStateModel.fromJson(
      raw,
      providerId: providerId,
      kind: kind.wireValue,
    );
  }

  bool _isCurrent(int generation) => !_disposed && generation == _generation;

  void _setState(ProviderAccountsState next) {
    if (_disposed) return;
    _state = next;
    onChanged?.call(next);
  }
}

const Object _unchanged = Object();
