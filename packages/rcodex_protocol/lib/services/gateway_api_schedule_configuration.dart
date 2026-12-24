part of 'gateway_api.dart';

/// 复用 Gateway 的连接解析和超时策略，配置目录仅在打开面板时读取。
extension ScheduleConfigurationGatewayApi on GatewayApi {
  Future<ScheduleConfigurationData> fetchScheduleConfiguration(
    AuthConfig config,
    ScheduleDraftModel draft,
  ) async {
    Future<Map<String, dynamic>> read(String path) async {
      final response = await _withResolvedConfig(
        config,
        (effective) => _gatewayHttpClient.get(
          GatewayEndpoint.buildHttpUri(effective, path),
          headers: _headers(effective),
        ),
      );
      if (response.statusCode != 200) {
        throw _responseException(response, '加载任务配置失败');
      }
      final json = _tryDecodeJsonObject(response.body);
      if (json == null) throw Exception(ProtocolText.current('任务配置暂不可用，请重试。'));
      return json;
    }

    // 已确认卡可能来自历史消息，必须读取当前任务版本，不能用卡片里的旧配置覆盖。
    final results = await Future.wait([
      read('/schedule-options'),
      draft.isPending
          ? Future.value(<String, dynamic>{})
          : read('/schedules/${Uri.encodeComponent(draft.scheduleId ?? '')}'),
    ]);
    final schedule = (results[1]['schedule'] as Map?)?.cast<String, dynamic>();
    final input = draft.isPending
        ? draft.input
        : schedule == null
        ? null
        : ScheduleDraftInputModel.fromJson(schedule);
    if (input == null) throw Exception(ProtocolText.current('任务配置暂不可用，请重试。'));
    return ScheduleConfigurationData(
      options: ScheduleConfigurationOptionsModel.fromJson(results[0]),
      input: input,
      expectedVersion: (schedule?['version'] as num?)?.toInt(),
    );
  }

  Future<ScheduleDraftModel> saveScheduleConfiguration(
    AuthConfig config, {
    required ScheduleDraftModel draft,
    required Map<String, dynamic> settings,
    int? expectedVersion,
  }) async {
    final path = draft.isPending
        ? '/schedule-drafts/${Uri.encodeComponent(draft.id)}/configure'
        : '/schedules/${Uri.encodeComponent(draft.scheduleId ?? '')}/configure-draft';
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effective, path),
        headers: _headers(effective),
        body: jsonEncode({
          'sourceSessionId': draft.sourceSessionId,
          if (draft.isPending) 'confirmationToken': draft.confirmationToken,
          if (!draft.isPending) 'expectedVersion': expectedVersion,
          'settings': settings,
        }),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '保存任务配置失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    final updated = (json?['draft'] as Map?)?.cast<String, dynamic>();
    if (updated == null) throw Exception(ProtocolText.current('任务配置暂不可用，请重试。'));
    return ScheduleDraftModel.fromJson(updated);
  }
}
