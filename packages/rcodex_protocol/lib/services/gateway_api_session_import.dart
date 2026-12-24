part of 'gateway_api.dart';

mixin _GatewayApiSessionImport on _GatewayApiBase {
  static const int _maxSessionImportPollErrors = 10;

  Future<ImportableThreadsPayload> fetchImportableThreads(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/importable-threads'),
        headers: {
          ..._headers(effectiveConfig),
          'X-Rcodex-Import-View': 'groups',
        },
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载可导入会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的可导入会话数据。'));
    }

    return ImportableThreadsPayload.fromJson(json);
  }

  Future<RemoteSessionModel> importSession(
    AuthConfig config, {
    required String threadId,
    String provider = 'codex',
    String? title,
    void Function(SessionImportJobModel job)? onProgress,
  }) async {
    // 导入任务存在于创建它的 Gateway 内存中，创建后固定使用同一地址轮询，
    // 避免 LAN/公网地址指向不同实例时查询不到任务。
    final effectiveConfig = await resolver.resolve(config);
    final response = await _withRequestTimeout(
      _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/sessions/import'),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'threadId': threadId,
          'provider': provider,
          'title': title,
          'async': true,
        }),
      ),
    );
    _pathTracker?.reportSuccess(
      original: config,
      effective: effectiveConfig,
      isP2pDirect: resolver.isP2pDirectConfig(config, effectiveConfig),
    );
    if (response.statusCode != 200 && response.statusCode != 202) {
      throw Exception(_friendlyErrorMessage(response, '导入已有会话失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的导入结果。'));
    }

    final immediateSession = json['session'];
    if (immediateSession is Map) {
      return RemoteSessionModel.fromJson(
        immediateSession.cast<String, dynamic>(),
      );
    }

    final rawJob = json['job'];
    if (rawJob is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的导入结果。'));
    }
    var job = SessionImportJobModel.fromJson(rawJob.cast<String, dynamic>());
    if (job.id.isEmpty) {
      throw Exception(ProtocolText.current('网关返回了无法识别的导入结果。'));
    }
    onProgress?.call(job);

    var consecutiveErrors = 0;
    while (!job.isTerminal) {
      if (sessionImportPollInterval > Duration.zero) {
        await Future<void>.delayed(sessionImportPollInterval);
      }
      try {
        final pollResponse = await _withRequestTimeout(
          _gatewayHttpClient.get(
            GatewayEndpoint.buildHttpUri(
              effectiveConfig,
              '/sessions/import/jobs/${Uri.encodeComponent(job.id)}',
            ),
            headers: _headers(effectiveConfig),
          ),
        );
        if (pollResponse.statusCode != 200) {
          throw Exception(_friendlyErrorMessage(pollResponse, '加载会话导入进度失败'));
        }
        final pollJson = _tryDecodeJsonObject(pollResponse.body);
        final nextJob = pollJson?['job'];
        if (nextJob is! Map) {
          throw Exception(ProtocolText.current('网关返回了无法识别的导入进度。'));
        }
        job = SessionImportJobModel.fromJson(nextJob.cast<String, dynamic>());
        consecutiveErrors = 0;
        onProgress?.call(job);
      } catch (error) {
        consecutiveErrors += 1;
        if (consecutiveErrors >= _maxSessionImportPollErrors) {
          rethrow;
        }
      }
    }

    if (job.isFailed) {
      throw Exception(
        (job.error?.trim().isNotEmpty ?? false)
            ? job.error!.trim()
            : ProtocolText.current('导入已有会话失败'),
      );
    }
    if (job.session == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的导入结果。'));
    }
    return job.session!;
  }
}
