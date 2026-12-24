part of '../agent_provider_repository.dart';

mixin _ProviderAccounts {
  GatewayApi get _api;

  Future<Map<String, dynamic>> officialAccount(
    AuthConfig config,
    String providerId,
  ) => _api.fetchOfficialCodexAccount(config, providerId);

  Future<ProviderQuotaSummaryModel> fetchProviderQuotaSummary(
    AuthConfig config, {
    bool refresh = false,
    QuotaQuery? query,
  }) => _api.fetchProviderQuotaSummary(config, refresh: refresh, query: query);

  Future<Map<String, dynamic>> startOfficialLogin(
    AuthConfig config,
    String providerId,
  ) => _api.startOfficialCodexLogin(config, providerId);

  // 复用协议包的 JSON 请求通道（同样用于插件动作），POST 不自动重试。
  Future<Map<String, dynamic>> codexAccountAction(
    AuthConfig config,
    String providerId,
    String action, {
    String? accountId,
    String? label,
  }) async {
    if (!const {'login', 'logout', 'remove', 'label'}.contains(action) ||
        (accountId == null ? action != 'login' : accountId.trim().isEmpty)) {
      throw ArgumentError('无效账号操作');
    }
    try {
      return await _api.scheduleRequest(
        config,
        '/providers/${Uri.encodeComponent(providerId)}/codex-account/$action',
        method: 'POST',
        body: {
          'accountId': ?accountId,
          if (action == 'login') 'mode': accountId == null ? 'new' : 'active',
          if (action == 'label') 'accountLabel': label,
        },
      );
    } on GatewayApiException catch (error) {
      if (error.statusCode == 404 && error.code == null) {
        throw Exception('当前服务不支持该账号操作，请升级后重试。');
      }
      rethrow;
    }
  }

  Future<void> cancelOfficialLogin(
    AuthConfig config,
    String providerId,
    String loginId,
  ) => _api.cancelOfficialCodexLogin(config, providerId, loginId);

  Future<void> logoutOfficialAccount(AuthConfig config, String providerId) =>
      _api.logoutOfficialCodex(config, providerId);

  Future<Map<String, dynamic>> switchOfficialCodexAccount(
    AuthConfig config,
    String providerId,
    String accountId,
  ) => _api.switchOfficialCodexAccount(config, providerId, accountId);

  Future<Map<String, dynamic>> setCodexAutoFailover(
    AuthConfig config,
    String providerId,
    bool enabled,
  ) => _api.setCodexAutoFailover(config, providerId, enabled);

  Future<Map<String, dynamic>> clearCodexCooldown(
    AuthConfig config,
    String providerId,
    String accountId, {
    String? scopeKey,
  }) => _api.clearCodexCooldown(
    config,
    providerId,
    accountId,
    scopeKey: scopeKey,
  );

  Future<Map<String, dynamic>> antigravityAccount(
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) => _api.fetchAntigravityAccount(
    config,
    providerId,
    forceRefresh: forceRefresh,
  );

  Future<Map<String, dynamic>> startAntigravityLogin(
    AuthConfig config,
    String providerId, {
    String mode = 'active',
    String? accountId,
    String? accountLabel,
  }) => _api.startAntigravityLogin(
    config,
    providerId,
    mode: mode,
    accountId: accountId,
    accountLabel: accountLabel,
  );

  Future<Map<String, dynamic>> submitAntigravityLoginCode(
    AuthConfig config,
    String providerId,
    String loginId,
    String code, {
    String? accountLabel,
  }) => _api.submitAntigravityLoginCode(
    config,
    providerId,
    loginId,
    code,
    accountLabel: accountLabel,
  );

  Future<void> cancelAntigravityLogin(
    AuthConfig config,
    String providerId, {
    String? loginId,
  }) => _api.cancelAntigravityLogin(config, providerId, loginId: loginId);

  Future<void> logoutAntigravityAccount(
    AuthConfig config,
    String providerId, {
    String? accountId,
  }) => _api.logoutAntigravityAccount(config, providerId, accountId: accountId);

  Future<Map<String, dynamic>> updateAntigravityAccountLabel(
    AuthConfig config,
    String providerId,
    String accountLabel, {
    String? accountId,
  }) => _api.updateAntigravityAccountLabel(
    config,
    providerId,
    accountLabel,
    accountId: accountId,
  );

  Future<Map<String, dynamic>> switchAntigravityAccount(
    AuthConfig config,
    String providerId,
    String accountId,
  ) => _api.switchAntigravityAccount(config, providerId, accountId);

  Future<Map<String, dynamic>> removeAntigravityAccount(
    AuthConfig config,
    String providerId,
    String accountId,
  ) => _api.removeAntigravityAccount(config, providerId, accountId);

  Future<Map<String, dynamic>> refreshAntigravityQuotas(
    AuthConfig config,
    String providerId, {
    String? accountId,
  }) => _api.refreshAntigravityQuotas(config, providerId, accountId: accountId);

  Future<Map<String, dynamic>> setAntigravityAutoFailover(
    AuthConfig config,
    String providerId,
    bool enabled,
  ) => _api.setAntigravityAutoFailover(config, providerId, enabled);

  Future<Map<String, dynamic>> clearAntigravityCooldown(
    AuthConfig config,
    String providerId,
    String accountId, {
    String? scopeKey,
  }) => _api.clearAntigravityCooldown(
    config,
    providerId,
    accountId,
    scopeKey: scopeKey,
  );
}
