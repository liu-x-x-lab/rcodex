part of 'gateway_api.dart';

mixin _GatewayApiSystem on _GatewayApiBase {
  Future<GatewayProtocolCapabilitiesModel> fetchProtocolCapabilities(
    AuthConfig config,
  ) async {
    try {
      final response = await _withResolvedConfig(
        config,
        (effectiveConfig) => _gatewayHttpClient.get(
          GatewayEndpoint.buildHttpUri(effectiveConfig, '/protocol'),
          headers: _headers(effectiveConfig),
        ),
      );
      if (response.statusCode != 200) {
        return const GatewayProtocolCapabilitiesModel.unsupported();
      }
      final json = _tryDecodeJsonObject(response.body);
      if (json == null) {
        return const GatewayProtocolCapabilitiesModel.unsupported();
      }
      return GatewayProtocolCapabilitiesModel.fromJson(json);
    } catch (_) {
      // 协议探测不能阻断现有会话刷新；未知状态必须按不支持助手处理。
      return const GatewayProtocolCapabilitiesModel.unsupported();
    }
  }

  Future<TokenUsageDashboardModel> fetchTokenUsageDashboard(
    AuthConfig config,
    TokenUsagePeriod period, {
    String? selectedDate,
  }) async {
    final response = await _getWithEtagCache(
      config,
      '/api/usage/summary',
      queryParameters: {
        'period': period.apiValue,
        if (period == TokenUsagePeriod.date && selectedDate != null)
          'date': selectedDate,
      },
      persist: period == TokenUsagePeriod.today,
    );
    if (response.statusCode == 400) {
      final errJson = _tryDecodeJsonObject(response.body);
      if (errJson?['error']?.toString() == 'invalid_usage_period') {
        final target = switch (period) {
          TokenUsagePeriod.thirtyDays => TokenUsagePeriod.sevenDays,
          TokenUsagePeriod.yesterday ||
          TokenUsagePeriod.thisWeek ||
          TokenUsagePeriod.thisMonth ||
          TokenUsagePeriod.date => TokenUsagePeriod.today,
          _ => null,
        };
        if (target == null)
          throw Exception(_friendlyErrorMessage(response, '加载 Token 用量失败'));
        final fallback = await fetchTokenUsageDashboard(config, target);
        return fallback.copyWith(isPeriodFallback: true);
      }
    }
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载 Token 用量失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的 Token 用量数据。'));
    }
    return TokenUsageDashboardModel.fromJson(json);
  }

  Future<int> refreshUsagePricing(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/api/usage/pricing/refresh',
        ),
        headers: _headers(effectiveConfig),
        body: '{}',
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '同步模型价格失败'));
    }
    final json = _tryDecodeJsonObject(response.body);
    return (json?['modelCount'] as num?)?.toInt() ?? 0;
  }

  Future<BoardPairingResult> createBoardPairing(
    AuthConfig config,
    BoardPairingPayload payload,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/boards/pairings'),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'boardId': payload.boardId,
          'boardUrl': payload.boardUrl,
          if (payload.name != null) 'name': payload.name,
        }),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '创建看板配对失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['token'] == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的看板配对数据。'));
    }
    return BoardPairingResult.fromJson(json);
  }

  Future<void> configureBoardPairing({
    required BoardPairingPayload payload,
    required String gatewayUrl,
    required String boardToken,
  }) async {
    final boardUri = Uri.parse(
      payload.boardUrl,
    ).replace(path: '/pairing/configure');
    final response = await _gatewayHttpClient
        .post(
          boardUri,
          headers: const {'Content-Type': 'application/json'},
          body: jsonEncode({
            'gatewayUrl': gatewayUrl,
            'token': boardToken,
            'deviceName': payload.name ?? 'rCodex Board',
          }),
        )
        .timeout(requestTimeout);
    if (response.statusCode != 200) {
      throw Exception(
        '${ProtocolText.current('写入看板配置失败：HTTP ')}${response.statusCode}',
      );
    }
  }

  Future<GatewayUpdateInfoModel> fetchGatewayUpdateInfo(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effective, '/diagnostics'),
        headers: {..._headers(effective), 'Cache-Control': 'no-cache'},
      ),
    );
    if (response.statusCode != 200) {
      throw GatewayApiException(
        statusCode: response.statusCode,
        message: response.statusCode == 401
            ? '登录已失效，请重新登录后再试。'
            : '无法获取可用更新，请稍后重新检查。',
      );
    }
    // 只解码更新字段，旧 Gateway 缺少新版 Provider 诊断时仍可更新。
    final update = _tryDecodeJsonObject(response.body)?['gatewayUpdate'];
    if (update is! Map<String, dynamic>) {
      throw const FormatException('Invalid Gateway update manifest');
    }
    return GatewayUpdateInfoModel.fromJson(update);
  }

  Future<GatewayUpdateStatus> fetchGatewayUpdateStatus(AuthConfig config) =>
      _gatewayUpdateRequest(config);

  Future<GatewayUpdateStatus> downloadGatewayUpdate(AuthConfig config) =>
      _gatewayUpdateRequest(config, action: 'download');

  Future<GatewayUpdateStatus> restartGatewayUpdate(AuthConfig config) =>
      _gatewayUpdateRequest(config, action: 'restart');

  Future<GatewayUpdateStatus> _gatewayUpdateRequest(
    AuthConfig config, {
    String? action,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) {
        final uri = GatewayEndpoint.buildHttpUri(
          effective,
          '/console-api/gateway-update${action == null ? '' : '/$action'}',
        );
        final headers = {..._headers(effective), 'Cache-Control': 'no-cache'};
        return action == null
            ? _gatewayHttpClient.get(uri, headers: headers)
            : _gatewayHttpClient.post(uri, headers: headers, body: '{}');
      },
      // 重启可能让响应丢失；写请求只发一次，随后通过只读状态回查。
      retryPrimaryOnFailure: action == null,
    );
    final body = _tryDecodeJsonObject(response.body);
    if (response.statusCode != 200 && response.statusCode != 202) {
      final code = body?['error'] is String ? body!['error'] as String : '';
      final message = switch (response.statusCode) {
        401 => '登录已失效，请重新登录后再试。',
        404 => '此 Gateway 暂不支持应用内更新，请先在部署设备上升级。',
        409 =>
          code == 'gateway_update_unsupported'
              ? '此 Gateway 不是通过全局 npm 安装，请在部署设备上更新。'
              : 'Gateway 更新状态已变化，请重新检查。',
        _ => '无法确认操作结果，请检查连接后重新查询。',
      };
      throw GatewayApiException(
        message: message,
        statusCode: response.statusCode,
        code: code,
      );
    }
    final status = body?['status'];
    if (status is! Map<String, dynamic>) {
      throw const FormatException('Invalid Gateway update response');
    }
    return GatewayUpdateStatus.fromJson(status);
  }

  Future<DiagnosticsInfoModel> fetchDiagnostics(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/diagnostics'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw Exception(_friendlyErrorMessage(response, '加载诊断信息失败'));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的诊断信息。'));
    }

    try {
      return DiagnosticsInfoModel.fromJson(json);
    } on FormatException {
      throw Exception(ProtocolText.current('网关返回了无法识别的诊断信息。'));
    }
  }

  /// 调用 Gateway `POST /diagnostics/p2p-probe` 协商一次 UDP 打洞探测窗口。
  Future<Map<String, dynamic>> probeP2p(
    AuthConfig config,
    Map<String, dynamic> payload,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/diagnostics/p2p-probe'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(payload),
      ),
      timeout: const Duration(seconds: 8),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode != 200 || json == null) {
      final code = json?['error']?.toString();
      final msg = json?['message']?.toString();
      if (response.statusCode == 429 || code == 'p2p_probe_busy') {
        throw GatewayApiException(
          message: (msg != null && msg.trim().isNotEmpty)
              ? msg
              : ProtocolText.current('已有探测在进行中，请稍后重试。'),
          statusCode: response.statusCode,
          code: code ?? 'p2p_probe_busy',
        );
      }
      throw GatewayApiException(
        message: _friendlyErrorMessage(response, 'P2P 探测请求失败'),
        statusCode: response.statusCode,
        code: code,
      );
    }
    return json;
  }

  /// 直连原始主地址/Relay 发起 `POST /p2p/tunnel/offer`（严禁经由 P2P 隧道自举）。
  Future<Map<String, dynamic>> createP2pTunnelOffer(
    AuthConfig config,
    Map<String, dynamic> payload,
  ) async {
    final directConfig = resolver.primaryConfig(config);
    final response = await _performTrackedRequest(
      config,
      directConfig,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/p2p/tunnel/offer'),
        headers: _headers(effectiveConfig),
        body: jsonEncode(payload),
      ),
      const Duration(seconds: 10),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode != 200 || json == null) {
      final code = json?['error']?.toString();
      final msg = json?['message']?.toString();
      throw GatewayApiException(
        message: (msg != null && msg.trim().isNotEmpty)
            ? msg
            : _friendlyErrorMessage(response, 'P2P 隧道协商请求失败'),
        statusCode: response.statusCode,
        code: code,
      );
    }
    return json;
  }

  /// 直连原始主地址/Relay 主动关闭指定 P2P 隧道会话。
  Future<void> closeP2pTunnel(AuthConfig config, String sessionId) async {
    final directConfig = resolver.primaryConfig(config);
    await _withRequestTimeout(
      _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUriFromSegments(directConfig, <String>[
          'p2p',
          'tunnel',
          sessionId,
        ]),
        headers: _authHeaders(directConfig),
      ),
      timeout: const Duration(seconds: 5),
    );
  }

  /// 拉取 `/widget/summary` 原始 JSON 文本（复用 LAN / P2P / Relay E2EE 全链路选路），用于直推原生端。
  Future<String?> fetchWidgetSummaryRaw(AuthConfig config) async {
    final response = await _withResolvedConfig(config, (effectiveConfig) {
      final uri = GatewayEndpoint.buildHttpUri(
        effectiveConfig,
        '/widget/summary',
      );
      return _gatewayHttpClient.get(
        uri,
        headers: {
          ..._authHeaders(effectiveConfig),
          'Accept': 'application/json',
        },
      );
    }, retryPrimaryOnFailure: false);
    if (response.statusCode >= 200 && response.statusCode < 300) {
      return response.body;
    }
    return null;
  }
}
