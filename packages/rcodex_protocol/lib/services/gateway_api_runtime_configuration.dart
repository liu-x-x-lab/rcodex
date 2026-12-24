part of 'gateway_api.dart';

mixin _GatewayApiRuntimeConfiguration on _GatewayApiBase {
  Future<CodexProviderConfigModel?> fetchCodexProviderConfig(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/codex/provider-config'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载模型 API 配置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || (configJson != null && configJson is! Map)) {
      throw Exception(ProtocolText.current('网关返回了无法识别的模型 API 配置。'));
    }

    return configJson == null
        ? null
        : CodexProviderConfigModel.fromJson(
            (configJson as Map).cast<String, dynamic>(),
          );
  }

  Future<CodexMemorySettingsModel> fetchCodexMemorySettings(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/codex/memory'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载记忆设置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || configJson is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的记忆设置。'));
    }
    return CodexMemorySettingsModel.fromJson(
      configJson.cast<String, dynamic>(),
    );
  }

  Future<CodexMemorySettingsModel> saveCodexMemorySettings(
    AuthConfig config,
    CodexMemorySettingsModel settings,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/codex/memory'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(settings.toJson()),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '保存记忆设置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || configJson is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的记忆设置。'));
    }
    return CodexMemorySettingsModel.fromJson(
      configJson.cast<String, dynamic>(),
    );
  }

  Future<void> resetCodexMemory(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/codex/memory/reset'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '清空空间记忆失败'));
    }
  }

  Future<CodexProviderConfigTestResult> testCodexProviderConfig(
    AuthConfig config,
    CodexProviderConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/provider-config/test',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson()),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '测试模型 API 连接失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的测试结果。'));
    }

    return CodexProviderConfigTestResult.fromJson(json);
  }

  Future<CodexProviderConfigModel> saveCodexProviderConfig(
    AuthConfig config,
    CodexProviderConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/codex/provider-config'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson()),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '保存模型 API 配置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || configJson is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的模型 API 配置。'));
    }

    return CodexProviderConfigModel.fromJson(
      configJson.cast<String, dynamic>(),
    );
  }

  Future<CodexProviderConfigModel?> refreshCodexProviderModels(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/provider-config/refresh-models',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '刷新模型列表失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || (configJson != null && configJson is! Map)) {
      throw Exception(ProtocolText.current('网关返回了无法识别的模型 API 配置。'));
    }

    return configJson == null
        ? null
        : CodexProviderConfigModel.fromJson(
            (configJson as Map).cast<String, dynamic>(),
          );
  }

  Future<ClaudeCodeConfigModel?> fetchClaudeCodeConfig(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/claude-code/config'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Claude Code 配置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || (configJson != null && configJson is! Map)) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 Claude Code 配置。'));
    }

    return configJson == null
        ? null
        : ClaudeCodeConfigModel.fromJson(
            (configJson as Map).cast<String, dynamic>(),
          );
  }

  Future<ClaudeCodeConfigTestResult> testClaudeCodeConfig(
    AuthConfig config,
    ClaudeCodeConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/claude-code/config/test',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson()),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '测试 Claude Code 连接失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的测试结果。'));
    }

    return ClaudeCodeConfigTestResult.fromJson(json);
  }

  Future<ClaudeCodeConfigModel> saveClaudeCodeConfig(
    AuthConfig config,
    ClaudeCodeConfigDraft draft,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/claude-code/config'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(draft.toJson()),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '保存 Claude Code 配置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final configJson = json?['config'];
    if (json == null || configJson is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 Claude Code 配置。'));
    }

    return ClaudeCodeConfigModel.fromJson(configJson.cast<String, dynamic>());
  }
}
