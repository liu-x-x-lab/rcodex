part of 'gateway_api.dart';

mixin _GatewayApiRemoteNodes on _GatewayApiBase {
  Future<List<RemoteNodeSummaryModel>> fetchRemoteNodes(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/nodes'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _remoteNodeException(response, '无法加载远程主机，请刷新重试。');
    }
    final decoded = _tryDecodeRemoteNodeJson(response.body);
    if (decoded is! List) {
      throw const RemoteNodeApiException(
        code: 'remote_node_invalid_response',
        message: '无法加载远程主机，请刷新重试。',
      );
    }
    return decoded
        .whereType<Map>()
        .map((item) => RemoteNodeSummaryModel.fromJson(item.cast<String, dynamic>()))
        .toList(growable: false);
  }

  Future<List<SshCandidateHostModel>> fetchSshCandidateHosts(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/nodes/ssh-candidates',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _remoteNodeException(response, '读取 SSH 配置失败，请稍后重试。');
    }
    final decoded = _tryDecodeRemoteNodeJson(response.body);
    if (decoded is! List) return const [];
    return decoded
        .whereType<Map>()
        .map((item) => SshCandidateHostModel.fromJson(item.cast<String, dynamic>()))
        .toList(growable: false);
  }

  Future<RemoteNodeSummaryModel> createRemoteNode(
    AuthConfig config,
    RemoteNodeInput input,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/nodes'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(input.toJson()),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _remoteNodeException(response, '添加远程主机失败');
    }
    final decoded = _tryDecodeJsonObject(response.body);
    if (decoded == null) {
      throw const RemoteNodeApiException(
        code: 'remote_node_invalid_response',
        message: '添加远程主机返回异常数据。',
      );
    }
    return RemoteNodeSummaryModel.fromJson(decoded);
  }

  Future<RemoteNodeSummaryModel> updateRemoteNode(
    AuthConfig config,
    String id,
    RemoteNodeInput input,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/nodes/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(input.toJson()),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _remoteNodeException(response, '保存远程主机失败');
    }
    final decoded = _tryDecodeJsonObject(response.body);
    if (decoded == null) {
      throw const RemoteNodeApiException(
        code: 'remote_node_invalid_response',
        message: '保存远程主机返回异常数据。',
      );
    }
    return RemoteNodeSummaryModel.fromJson(decoded);
  }

  Future<void> deleteRemoteNode(AuthConfig config, String id) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/nodes/${Uri.encodeComponent(id)}',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _remoteNodeException(response, '移除远程主机失败');
    }
  }

  Future<RemoteNodeProbeResultModel> probeRemoteNode(
    AuthConfig config,
    String id,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/nodes/${Uri.encodeComponent(id)}/probe',
        ),
        headers: _headers(effectiveConfig),
        body: '{}',
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 30),
    );
    if (response.statusCode != 200) {
      throw _remoteNodeException(response, '探测远程主机环境失败');
    }
    final decoded = _tryDecodeJsonObject(response.body);
    if (decoded == null) {
      throw const RemoteNodeApiException(
        code: 'remote_node_invalid_response',
        message: '环境探测返回异常数据。',
      );
    }
    return RemoteNodeProbeResultModel.fromJson(decoded);
  }

  Future<RemoteNodeSummaryModel> connectRemoteNode(
    AuthConfig config,
    String id,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/nodes/${Uri.encodeComponent(id)}/connect',
        ),
        headers: _headers(effectiveConfig),
        body: '{}',
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 45),
    );
    if (response.statusCode != 200) {
      throw _remoteNodeException(response, '连接远程主机失败');
    }
    final decoded = _tryDecodeJsonObject(response.body);
    if (decoded == null) {
      throw const RemoteNodeApiException(
        code: 'remote_node_invalid_response',
        message: '连接远程主机返回异常数据。',
      );
    }
    return RemoteNodeSummaryModel.fromJson(decoded);
  }

  Future<RemoteNodeSummaryModel> disconnectRemoteNode(
    AuthConfig config,
    String id,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/nodes/${Uri.encodeComponent(id)}/disconnect',
        ),
        headers: _headers(effectiveConfig),
        body: '{}',
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _remoteNodeException(response, '断开远程主机失败');
    }
    final decoded = _tryDecodeJsonObject(response.body);
    if (decoded == null) {
      throw const RemoteNodeApiException(
        code: 'remote_node_invalid_response',
        message: '断开远程主机返回异常数据。',
      );
    }
    return RemoteNodeSummaryModel.fromJson(decoded);
  }

  Future<List<RemoteNodeLogEntryModel>> fetchRemoteNodeLogs(
    AuthConfig config,
    String id,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/nodes/${Uri.encodeComponent(id)}/logs',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _remoteNodeException(response, '加载诊断日志失败');
    }
    final decoded = _tryDecodeRemoteNodeJson(response.body);
    if (decoded is! List) return const [];
    return decoded
        .whereType<Map>()
        .map((item) => RemoteNodeLogEntryModel.fromJson(item.cast<String, dynamic>()))
        .toList(growable: false);
  }

  Object? _tryDecodeRemoteNodeJson(String body) {
    try {
      return jsonDecode(body);
    } catch (_) {
      return null;
    }
  }

  RemoteNodeApiException _remoteNodeException(
    http.Response response,
    String fallback,
  ) {
    final decoded = _tryDecodeJsonObject(response.body);
    final code =
        decoded?['code']?.toString() ?? decoded?['error']?.toString() ?? '';
    final details = decoded?['details'];
    RemoteNodeProbeResultModel? probe;
    if (details is Map && details['probe'] is Map) {
      probe = RemoteNodeProbeResultModel.fromJson(
        (details['probe'] as Map).cast<String, dynamic>(),
      );
    }
    final message = translateRemoteNodeDiagnostic(code, fallback: fallback);
    return RemoteNodeApiException(code: code, message: message, probe: probe);
  }
}
