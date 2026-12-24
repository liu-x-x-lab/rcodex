part of 'gateway_api.dart';

mixin _GatewayApiSessions on _GatewayApiBase {
  Future<SessionPage> fetchSessionPage(
    AuthConfig config, {
    required SessionVisibility visibility,
    int limit = 50,
    String? cursor,
  }) async {
    final query = <String, String>{
      'limit': limit.toString(),
      'visibility': visibility.wireValue,
      if (cursor != null && cursor.trim().isNotEmpty) 'cursor': cursor.trim(),
    };
    final response = await _getWithEtagCache(
      config,
      '/sessions',
      queryParameters: query,
      persist: cursor == null && visibility == SessionVisibility.active,
    );

    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载会话失败'));
    }

    try {
      return SessionPage.fromPayload(jsonDecode(response.body));
    } catch (_) {
      throw Exception(ProtocolText.current('网关返回了无法识别的会话列表数据。'));
    }
  }

  Future<RemoteSessionModel> fetchSession(
    AuthConfig config,
    String sessionId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/sessions/$sessionId'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw GatewayApiException(
        message: _friendlyErrorMessage(response, '加载会话详情失败'),
        statusCode: response.statusCode,
      );
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的会话详情数据。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<SessionSummaryModel> fetchSessionSummary(
    AuthConfig config,
    String sessionId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/summary',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载会话概览失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['summary'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的会话概览数据。'));
    }

    return SessionSummaryModel.fromJson(
      (json['summary'] as Map).cast<String, dynamic>(),
    );
  }

  Future<SessionChangesSummaryModel> fetchSessionChanges(
    AuthConfig config,
    String sessionId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/changes',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载文件改动失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['changes'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的文件改动数据。'));
    }

    return SessionChangesSummaryModel.fromJson(
      (json['changes'] as Map).cast<String, dynamic>(),
    );
  }

  Future<SessionFileDiffChunkModel> fetchSessionFileDiff(
    AuthConfig config,
    String sessionId, {
    required String path,
    int cursor = 0,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/changes/diff',
          queryParameters: {'path': path, 'cursor': cursor.toString()},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载文件 diff 失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['diff'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的文件 diff 数据。'));
    }

    return SessionFileDiffChunkModel.fromJson(
      (json['diff'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> createSession(
    AuthConfig config, {
    required SessionType sessionType,
    String? workspacePath,
    required String prompt,
    bool deferFirstTurn = false,
    String? clientRequestId,
    bool hasAttachments = false,
    String? title,
    String provider = 'codex',
    String? providerConfigId,
    String? agentPreset,
    String? model,
    String? reasoningEffort,
    String? serviceTier,
    String? permissionMode,
  }) async {
    final assistant = sessionType == SessionType.assistant;
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/sessions'),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'sessionType': sessionType.wireValue,
          if (!assistant)
            'workspacePath': WorkspaceRootsModel.workspaceInputPath(
              workspacePath ?? '',
            ),
          'prompt': prompt,
          if (deferFirstTurn) 'deferFirstTurn': true,
          if (clientRequestId != null) 'clientRequestId': clientRequestId,
          if (hasAttachments) 'hasAttachments': true,
          'title': title,
          'provider': provider,
          if (providerConfigId?.trim().isNotEmpty == true)
            'providerConfigId': providerConfigId!.trim(),
          if (!assistant && agentPreset?.trim().isNotEmpty == true)
            'agentPreset': agentPreset!.trim(),
          if (model != null && model.trim().isNotEmpty) 'model': model.trim(),
          if (reasoningEffort != null && reasoningEffort.trim().isNotEmpty)
            'reasoningEffort': reasoningEffort.trim(),
          'serviceTier': serviceTier == 'fast' ? 'fast' : null,
          if (!assistant &&
              permissionMode != null &&
              permissionMode.trim().isNotEmpty)
            'permissionMode': permissionMode.trim(),
        }),
      ),
      retryPrimaryOnFailure: false,
      timeout: sessionStartupTimeout,
    );
    if (response.statusCode != 201 &&
        !(deferFirstTurn && response.statusCode == 200)) {
      throw _responseException(response, '创建会话失败');
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的会话创建结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> continueSession(
    AuthConfig config, {
    required String sessionId,
    required String prompt,
    List<SessionAttachmentModel> attachments = const [],
    List<WorkspaceFileReferenceModel> workspaceFileRefs = const [],
    String? model,
    String? reasoningEffort,
    String? serviceTier,
    String? permissionMode,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/turns',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'prompt': prompt,
          if (attachments.isNotEmpty)
            'attachments': attachments.map((item) => item.toJson()).toList(),
          if (workspaceFileRefs.isNotEmpty)
            'workspaceFileRefs': workspaceFileRefs
                .map((item) => item.toJson())
                .toList(),
          if (model != null && model.trim().isNotEmpty) 'model': model.trim(),
          if (reasoningEffort != null && reasoningEffort.trim().isNotEmpty)
            'reasoningEffort': reasoningEffort.trim(),
          'serviceTier': serviceTier == 'fast' ? 'fast' : null,
          if (permissionMode != null && permissionMode.trim().isNotEmpty)
            'permissionMode': permissionMode.trim(),
        }),
      ),
      retryPrimaryOnFailure: false,
      timeout: sessionStartupTimeout,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '继续会话失败');
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的继续会话结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> branchSession(
    AuthConfig config, {
    required String sessionId,
    required String requestId,
    String? lastTurnId,
    String? targetProviderConfigId,
    String? model,
    bool useExcerpt = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/branch',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'requestId': requestId,
          'lastTurnId': ?lastTurnId,
          'targetProviderConfigId': ?targetProviderConfigId,
          'model': ?model,
          if (useExcerpt) 'useExcerpt': true,
        }),
      ),
      // 用户重试复用 requestId；不要在网络切换中自动新建第二条聊天。
      retryPrimaryOnFailure: false,
      timeout: targetProviderConfigId == null
          ? sessionStartupTimeout
          : sessionStartupTimeout + const Duration(seconds: 60),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode == 404 && json?['error'] != 'session_not_found') {
      throw GatewayApiException(
        statusCode: 404,
        code: 'branch_gateway_upgrade_required',
        message: ProtocolText.current('当前网关暂不支持分支到新聊天，请升级网关后重试。'),
      );
    }
    if (response.statusCode != 201) {
      throw _responseException(response, '创建分支失败');
    }
    if (json?['session'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的新会话结果。'));
    }
    return RemoteSessionModel.fromJson(
      (json!['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> forkSession(
    AuthConfig config, {
    required String sessionId,
    String? prompt,
    String? title,
    String? model,
    String? reasoningEffort,
    bool clearReasoningEffort = false,
    String? serviceTier,
    String? permissionMode,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/fork',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          if (prompt != null && prompt.trim().isNotEmpty)
            'prompt': prompt.trim(),
          if (title != null && title.trim().isNotEmpty) 'title': title.trim(),
          if (model != null && model.trim().isNotEmpty) 'model': model.trim(),
          if (reasoningEffort != null && reasoningEffort.trim().isNotEmpty)
            'reasoningEffort': reasoningEffort.trim(),
          if (clearReasoningEffort && reasoningEffort == null)
            'reasoningEffort': null,
          'serviceTier': serviceTier == 'fast' ? 'fast' : null,
          if (permissionMode != null && permissionMode.trim().isNotEmpty)
            'permissionMode': permissionMode.trim(),
        }),
      ),
      retryPrimaryOnFailure: false,
      timeout: sessionStartupTimeout,
    );
    if (response.statusCode != 201) {
      throw _responseException(response, '新建延续会话失败');
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的新会话结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> updateSessionRuntimeConfig(
    AuthConfig config, {
    required String sessionId,
    String? model,
    String? reasoningEffort,
    String? serviceTier,
    String? permissionMode,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/runtime-config',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          if (model != null && model.trim().isNotEmpty) 'model': model.trim(),
          'reasoningEffort': reasoningEffort?.trim().isNotEmpty == true
              ? reasoningEffort!.trim()
              : null,
          'serviceTier': serviceTier == 'fast' ? 'fast' : null,
          if (permissionMode != null && permissionMode.trim().isNotEmpty)
            'permissionMode': permissionMode.trim(),
        }),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '更新会话运行配置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的会话配置结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> updateSessionMemoryMode(
    AuthConfig config, {
    required String sessionId,
    required bool enabled,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/memory-mode',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'mode': enabled ? 'enabled' : 'disabled'}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '更新会话记忆设置失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final sessionJson = json?['session'];
    if (json == null || sessionJson is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的会话记忆设置。'));
    }
    return RemoteSessionModel.fromJson(sessionJson.cast<String, dynamic>());
  }

  Future<RemoteSessionModel> interruptSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/interrupt',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '中断会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的会话中断结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> hideSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/hide',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '隐藏会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的隐藏结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> unhideSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/unhide',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '取消隐藏会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的取消隐藏结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> pinSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/pin',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '置顶会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的置顶结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> unpinSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/unpin',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '取消置顶会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的取消置顶结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<RemoteSessionModel> updateSessionDisplayName(
    AuthConfig config, {
    required String sessionId,
    required String displayName,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.patch(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/display-name',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'displayName': displayName}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '重命名会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的重命名结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }

  Future<void> deleteSession(
    AuthConfig config, {
    required String sessionId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/sessions/$sessionId'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '删除会话失败'));
    }
  }

  Future<RemoteSessionModel> steerSession(
    AuthConfig config, {
    required String sessionId,
    required String prompt,
    String? clientUserMessageId,
    String? deliveryMode,
    List<SessionAttachmentModel> attachments = const [],
    List<WorkspaceFileReferenceModel> workspaceFileRefs = const [],
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/steer',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'prompt': prompt,
          'clientUserMessageId': ?clientUserMessageId,
          'deliveryMode': ?deliveryMode,
          if (attachments.isNotEmpty)
            'attachments': attachments.map((item) => item.toJson()).toList(),
          if (workspaceFileRefs.isNotEmpty)
            'workspaceFileRefs': workspaceFileRefs
                .map((item) => item.toJson())
                .toList(),
        }),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '插话失败');
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的会话插话结果。'));
    }

    return RemoteSessionModel.fromJson(
      (json['session'] as Map).cast<String, dynamic>(),
    );
  }
}
