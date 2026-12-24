part of 'gateway_api.dart';

mixin _GatewayApiExtensions on _GatewayApiBase {
  Future<List<ExtensionSourceModel>> fetchExtensionSources(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/extensions/sources'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载扩展来源失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的扩展来源。'));
    }
    return ((json['sources'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (item) => ExtensionSourceModel.fromJson(item.cast<String, dynamic>()),
        )
        .where((item) => item.sourceId.isNotEmpty)
        .toList(growable: false);
  }

  Future<RuntimeExtensionListModel> fetchRuntimeExtensions(
    AuthConfig config, {
    required String sourceId,
    required String category,
    String? workspacePath,
    bool refresh = false,
  }) async {
    final query = <String, String>{
      if (workspacePath != null && workspacePath.trim().isNotEmpty)
        'cwd': workspacePath.trim(),
      if (refresh) 'refresh': 'true',
    };
    final response = await _withResolvedConfig(config, (effectiveConfig) {
      return _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUriFromSegments(effectiveConfig, [
          'extensions',
          'sources',
          sourceId,
          category,
        ], queryParameters: query.isEmpty ? null : query),
        headers: _headers(effectiveConfig),
      );
    });
    if (response.statusCode != 200) {
      throw _responseException(response, '加载运行时扩展失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的扩展列表。'));
    }
    return RuntimeExtensionListModel.fromJson(json);
  }

  Future<CodexExtensionListModel<CodexSkillModel>> fetchCodexSkills(
    AuthConfig config, {
    required String workspacePath,
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/skills',
          queryParameters: {
            'cwd': workspacePath,
            if (refresh) 'refresh': 'true',
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Codex Skills 失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 Skill 列表。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexSkillModel.fromJson);
  }

  Future<CodexSkillModel> setCodexSkillEnabled(
    AuthConfig config, {
    required String skillId,
    required String workspacePath,
    required bool enabled,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.patch(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/skills/${Uri.encodeComponent(skillId)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'cwd': workspacePath, 'enabled': enabled}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '更新 Skill 状态失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['skill'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 Skill 状态。'));
    }
    return CodexSkillModel.fromJson(
      (json['skill'] as Map).cast<String, dynamic>(),
    );
  }

  Future<CodexExtensionListModel<CodexPluginModel>> fetchCodexPlugins(
    AuthConfig config, {
    String? workspacePath,
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/plugins',
          queryParameters: {
            if (workspacePath != null && workspacePath.trim().isNotEmpty)
              'cwd': workspacePath.trim(),
            if (refresh) 'refresh': 'true',
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Codex 插件失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件列表。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexPluginModel.fromJson);
  }

  Future<CodexPluginDetailModel> fetchCodexPluginDetail(
    AuthConfig config,
    String pluginId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/plugins/${Uri.encodeComponent(pluginId)}',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载插件详情失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['plugin'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件详情。'));
    }
    return CodexPluginDetailModel.fromJson(
      (json['plugin'] as Map).cast<String, dynamic>(),
    );
  }

  Future<CodexPluginInstallResultModel> installCodexPlugin(
    AuthConfig config,
    String pluginId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/plugins/install',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'pluginId': pluginId}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '安装插件失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件安装结果。'));
    }
    return CodexPluginInstallResultModel.fromJson(json);
  }

  Future<void> uninstallCodexPlugin(
    AuthConfig config, {
    required String pluginId,
    required String confirmation,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/plugins/${Uri.encodeComponent(pluginId)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'confirmation': confirmation}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '卸载插件失败'));
    }
  }

  Future<CodexExtensionListModel<CodexMcpServerModel>> fetchCodexMcpServers(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/mcp-servers',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 MCP 状态失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 MCP 状态。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexMcpServerModel.fromJson);
  }

  Future<CodexExtensionListModel<CodexMcpServerModel>> refreshCodexMcpServers(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/mcp-servers/refresh',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '刷新 MCP 状态失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 MCP 状态。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexMcpServerModel.fromJson);
  }

  Future<CodexExtensionListModel<CodexAppModel>> fetchCodexApps(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/apps',
          queryParameters: {if (refresh) 'refresh': 'true'},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Codex Apps 失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 App 列表。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexAppModel.fromJson);
  }

  Future<CodexExtensionListModel<CodexHookModel>> fetchCodexHooks(
    AuthConfig config, {
    required String workspacePath,
    bool refresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/hooks',
          queryParameters: {
            'cwd': workspacePath,
            if (refresh) 'refresh': 'true',
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Codex Hooks 失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 Hooks 列表。'));
    }
    return CodexExtensionListModel.fromJson(json, CodexHookModel.fromJson);
  }

  Future<String> startCodexMcpOauth(
    AuthConfig config,
    String serverName,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/codex/extensions/mcp-servers/${Uri.encodeComponent(serverName)}/oauth',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '创建 MCP 授权失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    final url = json?['authorizationUrl']?.toString().trim() ?? '';
    if (url.isEmpty) {
      throw Exception(ProtocolText.current('网关没有返回 MCP 授权地址。'));
    }
    return url;
  }
}
