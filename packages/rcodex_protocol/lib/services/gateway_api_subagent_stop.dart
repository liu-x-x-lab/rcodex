part of 'gateway_api.dart';

/// 只使用服务端当前 Query 的能力清单，不从本地任务名称推断可停止性。
extension SubagentStopGatewayApi on GatewayApi {
  Future<Map<String, String>> fetchSubagentStopTargets(
    AuthConfig config,
    String sessionId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/sessions/${Uri.encodeComponent(sessionId)}/subagents/stop',
        ),
        headers: _headers(effective),
      ),
    );
    // 老 Gateway 未实现此接口，关系和流水仍然可用。
    if (response.statusCode == 404 || response.statusCode == 405) return {};
    if (response.statusCode != 200) {
      throw _responseException(response, '加载 Agent 停止状态失败');
    }
    return _subagentStopMap(response.body, 'targets', 'stopStatus');
  }

  Future<Map<String, String>> stopSubagents(
    AuthConfig config,
    String sessionId,
    List<String> threadIds,
  ) async {
    final ids = threadIds.toSet().toList(growable: false);
    if (ids.isEmpty ||
        ids.length > 20 ||
        ids.any((id) => id.trim().isEmpty || id.length > 2048)) {
      throw ArgumentError('invalid_thread_ids');
    }
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/sessions/${Uri.encodeComponent(sessionId)}/subagents/stop',
        ),
        headers: _headers(effective),
        body: jsonEncode({'threadIds': ids}),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '停止 Agent 失败');
    }
    return _subagentStopMap(response.body, 'results', 'status');
  }
}

Map<String, String> _subagentStopMap(
  String body,
  String field,
  String statusField,
) {
  final data = jsonDecode(body);
  if (data is! Map || data[field] is! List) {
    throw const FormatException('invalid_subagent_stop_response');
  }
  return {
    for (final value in (data[field] as List).take(20))
      if (value is Map && value['threadId'] is String)
        value['threadId'] as String: value[statusField]?.toString() ?? '',
  };
}
