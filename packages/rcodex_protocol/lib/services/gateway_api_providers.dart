part of 'gateway_api.dart';

mixin _GatewayApiProviders on _GatewayApiBase {
  Future<RuntimeModelCatalogModel> fetchRuntimeModels(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/models'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载模型列表失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的模型列表数据。'));
    }

    return RuntimeModelCatalogModel.fromJson(json);
  }

  Future<List<AgentProviderConfigModel>> fetchProviders(
    AuthConfig config,
  ) async {
    final response = await _getWithEtagCache(
      config,
      '/providers',
      persist: true,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载 Agent Provider 失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    final providers = json?['providers'];
    if (providers is! List) {
      throw GatewayProviderCatalogException(
        message: ProtocolText.current('网关返回了无法识别的 Provider 数据。'),
      );
    }
    try {
      return providers
          .whereType<Map>()
          .map(
            (item) =>
                AgentProviderConfigModel.fromJson(item.cast<String, dynamic>()),
          )
          .take(maxAgentProviderConfigs)
          .toList(growable: false);
    } catch (error) {
      throw GatewayProviderCatalogException(
        message: ProtocolText.current('网关返回了无法识别的 Provider 数据。'),
        cause: error,
      );
    }
  }

  Future<AgentPresetCatalogModel> fetchAgentPresets(
    AuthConfig config,
    String providerId,
  ) async {
    final normalizedProviderId = providerId.trim();
    if (normalizedProviderId.isEmpty) {
      throw Exception(ProtocolText.current('请选择 DeepSeek Harness Provider。'));
    }
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/${Uri.encodeComponent(normalizedProviderId)}/agent-presets',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载 Agent 模式失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 Agent 模式数据。'));
    }
    return AgentPresetCatalogModel.fromJson(json);
  }

  Future<Map<String, dynamic>> codexProviderImport(
    AuthConfig config, {
    String? toml,
    String? key,
    String? revision,
  }) async {
    final action = key == null ? 'preview' : 'confirm';
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/codex-import/$action',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'toml': ?toml, 'key': ?key, 'revision': ?revision}),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != (key == null ? 200 : 201)) {
      throw _responseException(response, '导入 Provider 失败');
    }
    return _tryDecodeJsonObject(response.body) ??
        (throw const FormatException('无效的 Provider 响应'));
  }

  Future<AgentProviderConfigModel> createProvider(
    AuthConfig config,
    AgentProviderConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/providers'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson()),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 201) {
      throw _responseException(response, '创建 Agent Provider 失败');
    }
    return _parseProviderConfigResponse(response.body);
  }

  Future<AgentProviderConfigModel> updateProvider(
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/${Uri.encodeComponent(providerId)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson(includeType: false)),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '保存 Agent Provider 失败');
    }
    return _parseProviderConfigResponse(response.body);
  }

  Future<ProviderTestResultModel> testProvider(
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/${Uri.encodeComponent(providerId)}/test',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson(includeType: false)),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '测试 Agent Provider 失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 Provider 测试结果。'));
    }
    return ProviderTestResultModel.fromJson(json);
  }

  Future<PiModelMetadata> fetchPiModelMetadata(
    AuthConfig config, {
    required String modelId,
    required String modelProvider,
    String? baseUrl,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/pi-agent/model-metadata',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'modelId': modelId,
          'modelProvider': modelProvider,
          'baseUrl': ?baseUrl,
        }),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '模型资料暂不可用，请稍后重试或手动填写。');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['recommendation'] is! Map) {
      throw Exception(ProtocolText.current('模型资料暂不可用，请稍后重试或手动填写。'));
    }
    return PiModelMetadata.fromJson(json);
  }

  Future<AgentProviderConfigModel> refreshProviderModels(
    AuthConfig config,
    String providerId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/${Uri.encodeComponent(providerId)}/refresh-models',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '刷新 Provider 模型失败');
    }
    return _parseProviderConfigResponse(response.body);
  }

  Future<void> deleteProvider(AuthConfig config, String providerId) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/${Uri.encodeComponent(providerId)}',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '删除 Agent Provider 失败');
    }
  }

  AgentProviderConfigModel _parseProviderConfigResponse(String body) {
    final json = _tryDecodeJsonObject(body);
    final configJson = json?['config'];
    if (configJson is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 Provider 数据。'));
    }
    return AgentProviderConfigModel.fromJson(
      configJson.cast<String, dynamic>(),
    );
  }

  Future<ProviderUsageModel> fetchProviderUsage(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/provider/usage',
          queryParameters: {if (refresh) 'refresh': 'true'},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '读取 Provider 额度失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 Provider 额度信息。'));
    }
    return ProviderUsageModel.fromJson(json);
  }

  Future<ProviderQuotaSummaryModel> fetchProviderQuotaSummary(
    AuthConfig config, {
    bool refresh = false,
    QuotaQuery? query,
  }) async {
    final response = await _withResolvedConfig(config, (effectiveConfig) async {
      final target = query?.target;
      final uri = GatewayEndpoint.buildHttpUri(
        effectiveConfig,
        '/providers/usage-summary',
        queryParameters: {
          if (environment.partialQuota || query != null) 'partial': '1',
          if (target != null) ...{
            'providerId': target.providerId,
            'accountId': target.accountId!,
          },
          if (query?.batchId != null) ...{
            'batchId': query!.batchId!,
            'after': '${query.after}',
          } else if (refresh)
            'refresh': '1',
        },
      );
      final request = http.AbortableRequest(
        'GET',
        uri,
        abortTrigger: query?.abort,
      )..headers.addAll(_headers(effectiveConfig));
      return http.Response.fromStream(await _gatewayHttpClient.send(request));
    });
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '读取模型额度失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的模型额度信息。'));
    }
    return ProviderQuotaSummaryModel.fromJson(json);
  }
}
