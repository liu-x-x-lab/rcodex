part of 'gateway_api.dart';

mixin _GatewayApiTemplates on _GatewayApiBase {
  Future<RoleTemplateListResponse> fetchTemplateRoles(
    AuthConfig config, {
    TemplateListQuery? query,
  }) async {
    final qp = query?.toQueryParameters();
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/templates/roles',
          queryParameters: (qp == null || qp.isEmpty) ? null : qp,
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载角色模板库失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的角色模板数据。'));
    }
    return RoleTemplateListResponse.fromJson(json);
  }

  Future<RoleTemplateModel> fetchTemplateRole(
    AuthConfig config,
    String id,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/templates/roles/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载角色模板详情失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['role'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的角色模板详情。'));
    }
    return RoleTemplateModel.fromJson(
      (json['role'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RoleTemplateModel> createTemplateRole(
    AuthConfig config,
    CreateOrUpdateRoleTemplateInput input,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/templates/roles'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(input.toJson()),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '创建角色模板失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['role'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的角色模板数据。'));
    }
    return RoleTemplateModel.fromJson(
      (json['role'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RoleTemplateModel> updateTemplateRole(
    AuthConfig config,
    String id,
    Map<String, dynamic> patch,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.patch(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/templates/roles/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(patch),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '更新角色模板失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['role'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的角色模板数据。'));
    }
    return RoleTemplateModel.fromJson(
      (json['role'] as Map).cast<String, dynamic>(),
    );
  }

  Future<void> deleteTemplateRole(AuthConfig config, String id) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/templates/roles/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '删除角色模板失败');
    }
  }

  Future<OrgBlueprintListResponse> fetchTemplateBlueprints(
    AuthConfig config, {
    TemplateListQuery? query,
  }) async {
    final qp = query?.toQueryParameters();
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/templates/blueprints',
          queryParameters: (qp == null || qp.isEmpty) ? null : qp,
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载团队蓝图库失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的团队蓝图数据。'));
    }
    return OrgBlueprintListResponse.fromJson(json);
  }

  Future<templates.OrgBlueprintDetailResponse> fetchTemplateBlueprintDetail(
    AuthConfig config,
    String id,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/templates/blueprints/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载团队蓝图详情失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['blueprint'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的团队蓝图详情。'));
    }
    return templates.OrgBlueprintDetailResponse.fromJson(json);
  }

  Future<OrgBlueprintModel> createTemplateBlueprint(
    AuthConfig config,
    CreateOrUpdateOrgBlueprintInput input,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/templates/blueprints'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(input.toJson()),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '创建团队蓝图失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['blueprint'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的团队蓝图数据。'));
    }
    return OrgBlueprintModel.fromJson(
      (json['blueprint'] as Map).cast<String, dynamic>(),
    );
  }

  Future<OrgBlueprintModel> updateTemplateBlueprint(
    AuthConfig config,
    String id,
    Map<String, dynamic> patch,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.patch(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/templates/blueprints/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(patch),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '更新团队蓝图失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['blueprint'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的团队蓝图数据。'));
    }
    return OrgBlueprintModel.fromJson(
      (json['blueprint'] as Map).cast<String, dynamic>(),
    );
  }

  Future<void> deleteTemplateBlueprint(AuthConfig config, String id) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/templates/blueprints/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '删除团队蓝图失败');
    }
  }

  Future<FromBotOrGroupScanResponse<RoleTemplateDraftModel>>
  saveTemplateRoleFromBot(
    AuthConfig config, {
    required String botId,
    bool? dryRun,
    bool? autoRedact,
    bool? acknowledgeWarnings,
    List<String>? includeKnowledgePaths,
    RoleTemplateDraftModel? overrides,
  }) async {
    final body = <String, dynamic>{
      'botId': botId,
      if (dryRun != null) 'dryRun': dryRun,
      if (autoRedact != null) 'autoRedact': autoRedact,
      if (acknowledgeWarnings != null)
        'acknowledgeWarnings': acknowledgeWarnings,
      if (includeKnowledgePaths != null)
        'includeKnowledgePaths': includeKnowledgePaths,
      if (overrides != null) 'overrides': overrides.toJson(),
    };
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/templates/roles/from-bot',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(body),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '沉淀角色模板失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的沉淀扫描结果。'));
    }
    return FromBotOrGroupScanResponse<RoleTemplateDraftModel>(
      dryRun: json['dryRun'] == true,
      draft: json['draft'] is Map
          ? RoleTemplateDraftModel.fromJson(
              (json['draft'] as Map).cast<String, dynamic>(),
            )
          : null,
      findings: ((json['findings'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) =>
                SanitizationFindingModel.fromJson(item.cast<String, dynamic>()),
          )
          .toList(growable: false),
      strippedFields: ((json['strippedFields'] as List?) ?? const [])
          .map((e) => e.toString())
          .toList(growable: false),
      availableKnowledgeFiles:
          ((json['availableKnowledgeFiles'] as List?) ?? const [])
              .whereType<Map>()
              .map(
                (item) => KnowledgeCandidateFileModel.fromJson(
                  item.cast<String, dynamic>(),
                ),
              )
              .toList(growable: false),
      blocked: json['blocked'] == true,
      role: json['role'] is Map
          ? RoleTemplateModel.fromJson(
              (json['role'] as Map).cast<String, dynamic>(),
            )
          : null,
    );
  }

  Future<FromBotOrGroupScanResponse<OrgBlueprintDraftModel>>
  saveTemplateBlueprintFromGroup(
    AuthConfig config, {
    required String groupId,
    bool? dryRun,
    bool? autoRedact,
    bool? acknowledgeWarnings,
    bool? includeKnowledge,
    OrgBlueprintDraftModel? overrides,
  }) async {
    final body = <String, dynamic>{
      'groupId': groupId,
      if (dryRun != null) 'dryRun': dryRun,
      if (autoRedact != null) 'autoRedact': autoRedact,
      if (acknowledgeWarnings != null)
        'acknowledgeWarnings': acknowledgeWarnings,
      if (includeKnowledge != null) 'includeKnowledge': includeKnowledge,
      if (overrides != null) 'overrides': overrides.toJson(),
    };
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/templates/blueprints/from-group',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(body),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '沉淀团队蓝图失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的蓝图沉淀结果。'));
    }
    return FromBotOrGroupScanResponse<OrgBlueprintDraftModel>(
      dryRun: json['dryRun'] == true,
      draft: json['draft'] is Map
          ? OrgBlueprintDraftModel.fromJson(
              (json['draft'] as Map).cast<String, dynamic>(),
            )
          : null,
      findings: ((json['findings'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) =>
                SanitizationFindingModel.fromJson(item.cast<String, dynamic>()),
          )
          .toList(growable: false),
      strippedFields: ((json['strippedFields'] as List?) ?? const [])
          .map((e) => e.toString())
          .toList(growable: false),
      blocked: json['blocked'] == true,
      blueprint: json['blueprint'] is Map
          ? OrgBlueprintModel.fromJson(
              (json['blueprint'] as Map).cast<String, dynamic>(),
            )
          : null,
    );
  }

  Future<ApplyOrgBlueprintResultModel> applyTemplateBlueprint(
    AuthConfig config,
    String id,
    ApplyOrgBlueprintRequest input,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/templates/blueprints/${Uri.encodeComponent(id)}/apply',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(input.toJson()),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 60),
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '应用团队蓝图失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['group'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的蓝图应用结果。'));
    }
    return ApplyOrgBlueprintResultModel.fromJson(json);
  }
}
