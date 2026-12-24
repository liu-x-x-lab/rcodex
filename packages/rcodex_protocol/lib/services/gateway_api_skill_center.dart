part of 'gateway_api.dart';

mixin _GatewayApiSkillCenter on _GatewayApiBase {
  Future<SkillCenterSkillsResponse> fetchSkillCenterSkills(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/skill-center/skills'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载技能列表失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的技能列表数据。'));
    }
    return SkillCenterSkillsResponse.fromJson(json);
  }

  Future<SkillCenterSkillModel> createSkillCenterSkill(
    AuthConfig config,
    CreateSkillRequest body,
  ) async {
    final hasRepo = body.repoUrl != null && body.repoUrl!.trim().isNotEmpty;
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/skill-center/skills'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(body.toJson()),
      ),
      retryPrimaryOnFailure: false,
      timeout: hasRepo ? const Duration(seconds: 35) : null,
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '创建技能失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['item'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的技能条目。'));
    }
    return SkillCenterSkillModel.fromJson(
      (json['item'] as Map).cast<String, dynamic>(),
    );
  }

  Future<SkillCenterSkillModel> updateSkillCenterSkill(
    AuthConfig config,
    String id,
    UpdateSkillRequest body,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/skill-center/skills/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(body.toJson()),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '更新技能失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['item'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的技能条目。'));
    }
    return SkillCenterSkillModel.fromJson(
      (json['item'] as Map).cast<String, dynamic>(),
    );
  }

  Future<void> deleteSkillCenterSkill(AuthConfig config, String id) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/skill-center/skills/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '删除技能失败');
    }
  }

  Future<List<LocalSkillCandidateModel>> fetchSkillCenterLocalCandidates(
    AuthConfig config, {
    bool forceRefresh = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/skill-center/local-candidates',
          queryParameters: forceRefresh ? const {'refresh': '1'} : null,
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '扫描本机技能目录失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的本机技能候选列表。'));
    }
    return ((json['items'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (item) =>
              LocalSkillCandidateModel.fromJson(item.cast<String, dynamic>()),
        )
        .toList(growable: false);
  }

  Future<AdoptLocalSkillResponse> adoptLocalSkill(
    AuthConfig config,
    AdoptLocalSkillRequest body,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/skill-center/adopt'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(body.toJson()),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '纳管本机技能失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['item'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的技能纳管结果。'));
    }
    return AdoptLocalSkillResponse.fromJson(json);
  }

  Future<SyncProjectionsResponse> syncSkillProjections(
    AuthConfig config, {
    String? runtime,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/skill-center/projections/sync',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          if (runtime != null && runtime.trim().isNotEmpty)
            'runtime': runtime.trim(),
        }),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '同步技能投影失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的同步状态。'));
    }
    return SyncProjectionsResponse.fromJson(json);
  }

  Future<SkillCenterMcpListResponse> fetchSkillCenterMcpServers(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/skill-center/mcp-servers',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载 MCP 服务列表失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 MCP 服务数据。'));
    }
    return SkillCenterMcpListResponse.fromJson(json);
  }

  Future<SkillCenterMcpServerModel> createSkillCenterMcpServer(
    AuthConfig config,
    CreateMcpServerRequest body,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/skill-center/mcp-servers',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(body.toJson()),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '创建 MCP 服务失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['item'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 MCP 服务条目。'));
    }
    return SkillCenterMcpServerModel.fromJson(
      (json['item'] as Map).cast<String, dynamic>(),
    );
  }

  Future<SkillCenterMcpServerModel> updateSkillCenterMcpServer(
    AuthConfig config,
    String id,
    UpdateMcpServerRequest body,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/skill-center/mcp-servers/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(body.toJson()),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '更新 MCP 服务失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['item'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 MCP 服务条目。'));
    }
    return SkillCenterMcpServerModel.fromJson(
      (json['item'] as Map).cast<String, dynamic>(),
    );
  }

  Future<McpLastTestResultModel> testSkillCenterMcpServer(
    AuthConfig config,
    String id,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/skill-center/mcp-servers/${Uri.encodeComponent(id)}/test',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 12),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '测试 MCP 服务连通性失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 MCP 测试结果。'));
    }
    return McpLastTestResultModel.fromJson(json);
  }

  Future<void> deleteSkillCenterMcpServer(
    AuthConfig config,
    String id,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/skill-center/mcp-servers/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '删除 MCP 服务失败');
    }
  }

  Future<MigrateFromPluginResponse> migrateSkillCenterFromPlugin(
    AuthConfig config,
    String pluginId, {
    bool? skills,
    bool? mcpServers,
    String? conflictStrategy,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/skill-center/migrate-from-plugin/${Uri.encodeComponent(pluginId)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          if (skills != null) 'skills': skills,
          if (mcpServers != null) 'mcpServers': mcpServers,
          if (conflictStrategy != null) 'conflictStrategy': conflictStrategy,
        }),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '从插件迁移技能/MCP 失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的迁移结果。'));
    }
    return MigrateFromPluginResponse.fromJson(json);
  }
}
