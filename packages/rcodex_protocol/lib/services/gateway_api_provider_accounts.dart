part of 'gateway_api.dart';

mixin _GatewayApiProviderAccounts on _GatewayApiBase {
  Future<Map<String, dynamic>> _officialCodexAccountRequest(
    AuthConfig config,
    String providerId, {
    String? action,
    Map<String, dynamic>? body,
  }) async {
    final endpoint =
        '/providers/${Uri.encodeComponent(providerId)}/codex-account${action == null ? '' : '/$action'}';
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => action == null
          ? _gatewayHttpClient.get(
              GatewayEndpoint.buildHttpUri(effectiveConfig, endpoint),
              headers: _headers(effectiveConfig),
            )
          : _gatewayHttpClient.post(
              GatewayEndpoint.buildHttpUri(effectiveConfig, endpoint),
              headers: _headers(effectiveConfig),
              body: jsonEncode(body ?? const {}),
            ),
      retryPrimaryOnFailure: action == null,
      timeout: action == null ? requestTimeout : sessionStartupTimeout,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '官方账号操作失败');
    }
    return _tryDecodeJsonObject(response.body) ?? <String, dynamic>{};
  }

  Future<Map<String, dynamic>> fetchOfficialCodexAccount(
    AuthConfig config,
    String providerId,
  ) => _officialCodexAccountRequest(config, providerId);

  Future<Map<String, dynamic>> startOfficialCodexLogin(
    AuthConfig config,
    String providerId,
  ) => _officialCodexAccountRequest(config, providerId, action: 'login');

  Future<void> cancelOfficialCodexLogin(
    AuthConfig config,
    String providerId,
    String loginId,
  ) async {
    await _officialCodexAccountRequest(
      config,
      providerId,
      action: 'cancel',
      body: {'loginId': loginId},
    );
  }

  Future<void> logoutOfficialCodex(AuthConfig config, String providerId) async {
    await _officialCodexAccountRequest(config, providerId, action: 'logout');
  }

  Future<Map<String, dynamic>> switchOfficialCodexAccount(
    AuthConfig config,
    String providerId,
    String accountId,
  ) => _officialCodexAccountRequest(
    config,
    providerId,
    action: 'switch',
    body: {'accountId': accountId},
  );

  Future<Map<String, dynamic>> setCodexAutoFailover(
    AuthConfig config,
    String providerId,
    bool enabled,
  ) => _officialCodexAccountRequest(
    config,
    providerId,
    action: 'auto-failover',
    body: {'enabled': enabled},
  );

  Future<Map<String, dynamic>> clearCodexCooldown(
    AuthConfig config,
    String providerId,
    String accountId, {
    String? scopeKey,
  }) {
    final normalizedScope = scopeKey?.trim() ?? '';
    return _officialCodexAccountRequest(
      config,
      providerId,
      action: 'clear-cooldown',
      body: {
        'accountId': accountId,
        if (normalizedScope.isNotEmpty) 'scopeKey': normalizedScope,
      },
    );
  }

  Future<Map<String, dynamic>> setAntigravityAutoFailover(
    AuthConfig config,
    String providerId,
    bool enabled,
  ) => _antigravityAccountRequest(
    config,
    providerId,
    action: 'auto-failover',
    body: {'enabled': enabled},
  );

  Future<Map<String, dynamic>> clearAntigravityCooldown(
    AuthConfig config,
    String providerId,
    String accountId, {
    String? scopeKey,
  }) {
    final normalizedScope = scopeKey?.trim() ?? '';
    return _antigravityAccountRequest(
      config,
      providerId,
      action: 'clear-cooldown',
      body: {
        'accountId': accountId,
        if (normalizedScope.isNotEmpty) 'scopeKey': normalizedScope,
      },
    );
  }

  Future<Map<String, dynamic>> _antigravityAccountRequest(
    AuthConfig config,
    String providerId, {
    String? action,
    bool forceRefresh = false,
    Map<String, dynamic>? body,
  }) async {
    final query = action == null && forceRefresh ? '?refresh=1' : '';
    final endpoint =
        '/providers/${Uri.encodeComponent(providerId)}/antigravity-account${action == null ? '' : '/$action'}$query';
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => action == null
          ? _gatewayHttpClient.get(
              GatewayEndpoint.buildHttpUri(effectiveConfig, endpoint),
              headers: _headers(effectiveConfig),
            )
          : _gatewayHttpClient.post(
              GatewayEndpoint.buildHttpUri(effectiveConfig, endpoint),
              headers: _headers(effectiveConfig),
              body: jsonEncode(body ?? const {}),
            ),
      retryPrimaryOnFailure: action == null,
      timeout: action == null ? requestTimeout : sessionStartupTimeout,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, 'Antigravity 账号操作失败');
    }
    return _tryDecodeJsonObject(response.body) ?? <String, dynamic>{};
  }

  Future<Map<String, dynamic>> fetchAntigravityAccount(
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) => _antigravityAccountRequest(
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
  }) {
    final normalizedAccountId = accountId?.trim() ?? '';
    final normalizedLabel = accountLabel?.trim() ?? '';
    return _antigravityAccountRequest(
      config,
      providerId,
      action: 'login',
      body: {
        if (mode != 'active') 'mode': mode,
        if (normalizedAccountId.isNotEmpty) 'accountId': normalizedAccountId,
        if (normalizedLabel.isNotEmpty) 'accountLabel': normalizedLabel,
      },
    );
  }

  Future<Map<String, dynamic>> submitAntigravityLoginCode(
    AuthConfig config,
    String providerId,
    String loginId,
    String code, {
    String? accountLabel,
  }) {
    final normalizedLabel = accountLabel?.trim() ?? '';
    return _antigravityAccountRequest(
      config,
      providerId,
      action: 'submit',
      body: {
        'loginId': loginId,
        'code': code,
        if (normalizedLabel.isNotEmpty) 'accountLabel': normalizedLabel,
      },
    );
  }

  Future<void> cancelAntigravityLogin(
    AuthConfig config,
    String providerId, {
    String? loginId,
  }) async {
    await _antigravityAccountRequest(
      config,
      providerId,
      action: 'cancel',
      body: loginId == null ? const {} : {'loginId': loginId},
    );
  }

  Future<void> logoutAntigravityAccount(
    AuthConfig config,
    String providerId, {
    String? accountId,
  }) async {
    final normalizedAccountId = accountId?.trim() ?? '';
    await _antigravityAccountRequest(
      config,
      providerId,
      action: 'logout',
      body: normalizedAccountId.isEmpty
          ? const {}
          : {'accountId': normalizedAccountId},
    );
  }

  Future<Map<String, dynamic>> updateAntigravityAccountLabel(
    AuthConfig config,
    String providerId,
    String accountLabel, {
    String? accountId,
  }) {
    final normalizedAccountId = accountId?.trim() ?? '';
    return _antigravityAccountRequest(
      config,
      providerId,
      action: 'label',
      body: {
        'accountLabel': accountLabel,
        if (normalizedAccountId.isNotEmpty) 'accountId': normalizedAccountId,
      },
    );
  }

  Future<Map<String, dynamic>> switchAntigravityAccount(
    AuthConfig config,
    String providerId,
    String accountId,
  ) => _antigravityAccountRequest(
    config,
    providerId,
    action: 'switch',
    body: {'accountId': accountId},
  );

  Future<Map<String, dynamic>> removeAntigravityAccount(
    AuthConfig config,
    String providerId,
    String accountId,
  ) => _antigravityAccountRequest(
    config,
    providerId,
    action: 'remove',
    body: {'accountId': accountId},
  );

  Future<Map<String, dynamic>> refreshAntigravityQuotas(
    AuthConfig config,
    String providerId, {
    String? accountId,
  }) {
    final normalizedAccountId = accountId?.trim() ?? '';
    return _antigravityAccountRequest(
      config,
      providerId,
      action: 'refresh-quotas',
      body: normalizedAccountId.isEmpty
          ? const {}
          : {'accountId': normalizedAccountId},
    );
  }

  Future<CodexAccountUsageModel> fetchCodexAccountUsage(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/account-usage',
          queryParameters: {if (refresh) 'refresh': 'true'},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '读取 Codex 账号额度失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的账号额度信息。'));
    }
    return CodexAccountUsageModel.fromJson(json);
  }
}
