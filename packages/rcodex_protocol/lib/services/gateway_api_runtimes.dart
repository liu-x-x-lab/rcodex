part of 'gateway_api.dart';

extension RuntimesGatewayApi on GatewayApi {
  /// 读取系统级 CLI 运行时设置（含 ACP 并发进程上限及边界）。
  Future<SystemRuntimeSettingsModel> fetchSystemRuntimeSettings(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/system/runtime-settings',
        ),
        headers: _headers(effective),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, ProtocolText.current('读取 CLI 并发设置失败'));
    }
    final data = _tryDecodeJsonObject(response.body);
    if (data == null) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的 CLI 并发设置格式异常。'),
      );
    }
    return SystemRuntimeSettingsModel.fromJson(data);
  }

  /// 更新系统级 ACP CLI 并发上限并立即热生效。
  Future<SystemRuntimeSettingsModel> updateSystemRuntimeSettings(
    AuthConfig config, {
    required int acpMaxProcesses,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/system/runtime-settings',
        ),
        headers: _headers(effective),
        body: jsonEncode({'acpMaxProcesses': acpMaxProcesses}),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, ProtocolText.current('保存 CLI 并发设置失败'));
    }
    final data = _tryDecodeJsonObject(response.body);
    if (data == null) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的 CLI 并发设置格式异常。'),
      );
    }
    return SystemRuntimeSettingsModel.fromJson(data);
  }

  /// 获取所有受管 CLI 状态，可选触发远端版本检查。
  Future<List<ManagedRuntimeStatusModel>> fetchRuntimes(
    AuthConfig config, {
    bool checkUpdate = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/runtimes',
          queryParameters: checkUpdate ? {'checkUpdate': '1'} : null,
        ),
        headers: _headers(effective),
      ),
      timeout: checkUpdate ? const Duration(seconds: 30) : null,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, ProtocolText.current('加载受管 CLI 列表失败'));
    }
    final data = _tryDecodeJsonObject(response.body);
    final raw = data?['runtimes'];
    if (data == null || raw is! List) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的 CLI 列表格式异常。'),
      );
    }
    return raw
        .whereType<Map>()
        .map(
          (e) => ManagedRuntimeStatusModel.fromJson(e.cast<String, dynamic>()),
        )
        .toList(growable: false);
  }

  /// 查询单个受管 CLI 状态。
  Future<ManagedRuntimeStatusModel> fetchRuntime(
    AuthConfig config,
    String id, {
    bool checkUpdate = false,
  }) async {
    final encoded = Uri.encodeComponent(id);
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effective,
          '/runtimes/$encoded',
          queryParameters: checkUpdate ? {'checkUpdate': '1'} : null,
        ),
        headers: _headers(effective),
      ),
      timeout: checkUpdate ? const Duration(seconds: 30) : null,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, ProtocolText.current('读取 CLI 状态失败'));
    }
    final data = _tryDecodeJsonObject(response.body);
    if (data == null || data['runtime'] is! Map) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的 CLI 状态格式异常。'),
      );
    }
    return ManagedRuntimeStatusModel.fromJson(
      (data['runtime'] as Map).cast<String, dynamic>(),
    );
  }

  /// 安装指定受管 CLI。
  Future<ManagedRuntimeStatusModel> installRuntime(
    AuthConfig config,
    String id,
  ) => _mutateRuntime(
    config,
    id,
    action: 'install',
    fallbackMessage: '安装 CLI 失败',
  );

  /// 更新指定受管 CLI。
  Future<ManagedRuntimeStatusModel> updateRuntime(
    AuthConfig config,
    String id,
  ) => _mutateRuntime(
    config,
    id,
    action: 'update',
    fallbackMessage: '更新 CLI 失败',
  );

  Future<ManagedRuntimeStatusModel> _mutateRuntime(
    AuthConfig config,
    String id, {
    required String action,
    required String fallbackMessage,
  }) async {
    final encoded = Uri.encodeComponent(id);
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effective, '/runtimes/$encoded/$action'),
        headers: _headers(effective),
        body: jsonEncode(const <String, dynamic>{}),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(minutes: 3),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, ProtocolText.current(fallbackMessage));
    }
    final data = _tryDecodeJsonObject(response.body);
    if (data == null || data['runtime'] is! Map) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的 CLI 操作结果格式异常。'),
      );
    }
    return ManagedRuntimeStatusModel.fromJson(
      (data['runtime'] as Map).cast<String, dynamic>(),
    );
  }
}
