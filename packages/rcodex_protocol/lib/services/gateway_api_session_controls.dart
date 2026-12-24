part of 'gateway_api.dart';

mixin _GatewayApiSessionControls on _GatewayApiBase {
  Future<List<ApprovalRuleModel>> fetchApprovalRules(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/approval-rules'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载自动授权规则失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的自动授权规则数据。'));
    }

    return ((json['rules'] as List?) ?? const [])
        .map(
          (item) =>
              ApprovalRuleModel.fromJson((item as Map).cast<String, dynamic>()),
        )
        .toList();
  }

  Future<void> deleteApprovalRule(AuthConfig config, String ruleId) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/approval-rules/$ruleId',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '删除自动授权规则失败'));
    }
  }

  Future<List<ApprovalRequestModel>> fetchApprovals(
    AuthConfig config,
    String sessionId, {
    bool pendingOnly = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/approvals',
          queryParameters: {if (pendingOnly) 'status': 'pending'},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载审批失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的审批数据。'));
    }

    return ((json['approvals'] as List?) ?? const [])
        .map(
          (item) => ApprovalRequestModel.fromJson(
            (item as Map).cast<String, dynamic>(),
          ),
        )
        .toList();
  }

  Future<ScheduleDraftModel> resolveScheduleDraft(
    AuthConfig config, {
    required ScheduleDraftModel draft,
    required bool confirm,
  }) async {
    final confirmationToken = draft.confirmationToken?.trim() ?? '';
    if (draft.id.isEmpty ||
        draft.sourceSessionId.isEmpty ||
        confirmationToken.isEmpty) {
      throw Exception(ProtocolText.current('任务确认信息已失效，请刷新会话后重试。'));
    }
    final action = confirm ? 'confirm' : 'cancel';
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/schedule-drafts/${draft.id}/$action',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'sourceSessionId': draft.sourceSessionId,
          'confirmationToken': confirmationToken,
        }),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, confirm ? '确认定时任务失败' : '取消定时任务失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    final draftJson = (json?['draft'] as Map?)?.cast<String, dynamic>();
    if (draftJson == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的任务草稿结果。'));
    }
    return ScheduleDraftModel.fromJson({
      ...draftJson,
      'id': draftJson['id'] ?? draft.id,
      'operation': draftJson['operation'] ?? draft.operation,
      'sourceSessionId': draftJson['sourceSessionId'] ?? draft.sourceSessionId,
      'createdAt': draftJson['createdAt'] ?? draft.createdAt,
      'expiresAt': draftJson['expiresAt'] ?? draft.expiresAt,
      'input': draftJson['input'] ?? draft.input?.toJson(),
    });
  }

  Future<List<ScheduleDraftModel>> fetchPendingScheduleDrafts(
    AuthConfig config,
    String sessionId, {
    int limit = 20,
  }) async {
    final effectiveLimit = limit.clamp(1, 20);
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/schedule-drafts',
          queryParameters: {
            'status': 'pending',
            'limit': effectiveLimit.toString(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载待确认定时任务失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的任务草稿数据。'));
    }
    return ((json['drafts'] as List?) ?? const [])
        .take(effectiveLimit)
        .map(
          (item) => ScheduleDraftModel.fromJson(
            (item as Map).cast<String, dynamic>(),
          ),
        )
        .where((draft) => draft.id.isNotEmpty && draft.canResolve)
        .toList(growable: false);
  }

  Future<String?> fetchScheduleRunSessionId(
    AuthConfig config,
    String runId,
  ) async {
    final normalizedRunId = runId.trim();
    if (normalizedRunId.isEmpty) return null;
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/schedule-runs/$normalizedRunId',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载定时任务执行会话失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    final run = (json?['run'] as Map?)?.cast<String, dynamic>();
    final sessionId = run?['sessionId']?.toString().trim() ?? '';
    return sessionId.isEmpty ? null : sessionId;
  }

  Future<ApprovalRequestModel> resolveApproval(
    AuthConfig config, {
    required String sessionId,
    required String approvalId,
    required String decision,
    String? note,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/approvals/$approvalId/resolve',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'decision': decision, 'note': note}),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '提交审批失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的审批结果。'));
    }

    return ApprovalRequestModel.fromJson(
      (json['approval'] as Map).cast<String, dynamic>(),
    );
  }

  Future<List<InputRequestModel>> fetchInputRequests(
    AuthConfig config,
    String sessionId, {
    bool pendingOnly = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/input-requests',
          // 取最近状态以校准丢失的提交回包；历史题目仍随消息分页读取。
          queryParameters: {
            if (pendingOnly) 'status': 'pending',
            'limit': '128',
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载选择项失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的选择项数据。'));
    }

    return ((json['requests'] as List?) ?? const [])
        .map(
          (item) =>
              InputRequestModel.fromJson((item as Map).cast<String, dynamic>()),
        )
        .toList();
  }

  Future<TurnFileUndoPreview> fetchTurnFileUndo(
    AuthConfig config, {
    required String sessionId,
    required String turnId,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/sessions/${Uri.encodeComponent(sessionId)}/turns/${Uri.encodeComponent(turnId)}/file-undo',
        ),
        headers: _headers(effective),
      ),
    );
    return _decodeTurnFileUndo(response);
  }

  Future<TurnFileUndoPreview> executeTurnFileUndo(
    AuthConfig config, {
    required String sessionId,
    required String turnId,
    required TurnFileUndoRequest request,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/sessions/${Uri.encodeComponent(sessionId)}/turns/${Uri.encodeComponent(turnId)}/file-undo',
        ),
        headers: _headers(effective),
        body: jsonEncode(request.toJson()),
      ),
      retryPrimaryOnFailure: false,
      timeout: sessionStartupTimeout,
    );
    return _decodeTurnFileUndo(response);
  }

  TurnFileUndoPreview _decodeTurnFileUndo(http.Response response) {
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode == 404 &&
        !['record_missing', 'session_not_found'].contains(json?['error'])) {
      throw GatewayApiException(
        statusCode: 404,
        code: 'undo_gateway_upgrade_required',
        message: ProtocolText.current('当前网关暂不支持按轮撤销，请升级网关后重试。'),
      );
    }
    if (response.statusCode != 200) {
      throw _responseException(response, '文件操作失败，请重新检查后重试。');
    }
    if (json == null) {
      throw FormatException(ProtocolText.current('网关返回了无法识别的文件操作结果。'));
    }
    return TurnFileUndoPreview.fromJson(json);
  }

  Future<InputRequestModel> resolveInputRequest(
    AuthConfig config, {
    required String sessionId,
    required String requestId,
    required Map<String, List<String>> answers,
    String? submissionId,
    List<String> skippedQuestionIds = const [],
    bool continueAfterTurn = false,
    bool cancel = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/input-requests/$requestId/resolve',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'answers': answers,
          'submissionId': ?submissionId,
          'skippedQuestionIds': skippedQuestionIds,
          'continueAfterTurn': continueAfterTurn,
          if (cancel) 'cancel': true,
        }),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '提交选择项失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的选择项结果。'));
    }

    return InputRequestModel.fromJson(
      (json['request'] as Map).cast<String, dynamic>(),
    );
  }
}
