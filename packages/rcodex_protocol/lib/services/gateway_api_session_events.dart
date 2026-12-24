part of 'gateway_api.dart';

mixin _GatewayApiSessionEvents on _GatewayApiBase {
  Future<List<GatewayEvent>> fetchSessionEvents(
    AuthConfig config,
    String sessionId, {
    bool? includeRaw,
    int limit = 1200,
    String? before,
    String? after,
  }) async {
    final page = await fetchSessionEventPage(
      config,
      sessionId,
      includeRaw: includeRaw,
      limit: limit,
      before: before,
      after: after,
    );
    return page.events;
  }

  Future<SessionEventPage> fetchSessionEventPage(
    AuthConfig config,
    String sessionId, {
    bool? includeRaw,
    int limit = 1200,
    String? before,
    String? after,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/events',
          queryParameters: {
            if (includeRaw != null) 'includeRaw': includeRaw.toString(),
            'limit': limit.toString(),
            if (before != null && before.trim().isNotEmpty)
              'before': before.trim(),
            if (after != null && after.trim().isNotEmpty) 'after': after.trim(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载会话事件失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的会话事件数据。'));
    }

    final events = ((json['events'] as List?) ?? const []).map((item) {
      final entry = (item as Map).cast<String, dynamic>();
      return GatewayEvent.fromJson(
        (entry['message'] as Map).cast<String, dynamic>(),
      );
    }).toList();
    final turnFileCounts = <String, int>{};
    final rawTurnFileCounts = json['turnFileCounts'];
    if (rawTurnFileCounts is Map) {
      for (final entry in rawTurnFileCounts.entries) {
        final turnId = entry.key.toString().trim();
        final count = _nonNegativeInt(entry.value);
        if (turnId.isNotEmpty && count != null) {
          turnFileCounts[turnId] = count;
        }
      }
    }
    final turnFileChanges = <String, SessionTurnFileChangesModel>{};
    final rawTurnFileChanges = json['turnFileChanges'];
    if (rawTurnFileChanges is Map) {
      for (final entry in rawTurnFileChanges.entries) {
        final turnId = entry.key.toString().trim();
        final value = entry.value;
        if (turnId.isEmpty || value is! Map) {
          continue;
        }
        turnFileChanges[turnId] = SessionTurnFileChangesModel.fromJson(
          value.cast<String, dynamic>(),
        );
      }
    }
    return SessionEventPage(
      events: events,
      hasMore: json['hasMore'] == true,
      nextBefore: json['nextBefore'] as String?,
      nextAfter: json['nextAfter'] as String?,
      tokenUsage: SessionTokenUsageModel.fromJsonObject(json['tokenUsage']),
      turnFileCounts: Map.unmodifiable(turnFileCounts),
      turnFileChanges: Map.unmodifiable(turnFileChanges),
    );
  }

  /// 获取会话的 Agent Timeline（Claude Code 等 Provider 的结构化内容）。
  Future<AgentTimelinePage> fetchSessionTimeline(
    AuthConfig config,
    String sessionId, {
    int limit = 200,
    String? cursor,
    int? afterSequence,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/timeline',
          queryParameters: {
            'limit': limit.toString(),
            if (afterSequence != null && afterSequence > 0)
              'afterSequence': afterSequence.toString()
            else if (cursor != null && cursor.trim().isNotEmpty)
              'cursor': cursor.trim(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载会话时间线失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的会话时间线数据。'));
    }
    return AgentTimelinePage.fromJson(json);
  }

  Future<SessionSubagentEventPage> fetchSessionSubagentEventPage(
    AuthConfig config, {
    required String sessionId,
    required String threadId,
    int limit = 120,
    String? before,
    String? after,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/subagents/$threadId/events',
          queryParameters: {
            'limit': limit.toString(),
            if (before != null && before.trim().isNotEmpty)
              'before': before.trim(),
            if (after != null && after.trim().isNotEmpty) 'after': after.trim(),
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载子 Agent 记录失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    final agentJson = (json?['agent'] as Map?)?.cast<String, dynamic>();
    if (json == null || agentJson == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的子 Agent 数据。'));
    }
    final events = ((json['events'] as List?) ?? const [])
        .map((item) {
          final entry = (item as Map).cast<String, dynamic>();
          return GatewayEvent.fromJson(
            (entry['message'] as Map).cast<String, dynamic>(),
          );
        })
        .toList(growable: false);
    return SessionSubagentEventPage(
      agent: SessionSubagentModel.fromJson(
        agentJson,
        fallbackUpdatedAt: DateTime.now().toUtc().toIso8601String(),
      ),
      events: events,
      hasMore: json['hasMore'] == true,
      nextBefore: json['nextBefore'] as String?,
      nextAfter: json['nextAfter'] as String?,
    );
  }
}
