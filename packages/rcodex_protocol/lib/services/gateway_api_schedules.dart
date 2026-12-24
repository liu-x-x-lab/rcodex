part of 'gateway_api.dart';

extension SchedulesGatewayApi on GatewayApi {
  Future<Map<String, dynamic>> scheduleRequest(
    AuthConfig config,
    String path, {
    String method = 'GET',
    Map<String, String>? query,
    Map<String, dynamic>? body,
  }) async {
    final response = await _withResolvedConfig(config, (effective) {
      final uri = GatewayEndpoint.buildHttpUri(
        effective,
        path,
      ).replace(queryParameters: query);
      final headers = _headers(effective);
      return switch (method) {
        'POST' => _gatewayHttpClient.post(
          uri,
          headers: headers,
          body: jsonEncode(body),
        ),
        'PUT' => _gatewayHttpClient.put(
          uri,
          headers: headers,
          body: jsonEncode(body),
        ),
        'DELETE' => _gatewayHttpClient.delete(
          uri,
          headers: headers,
          body: body == null ? null : jsonEncode(body),
        ),
        _ => _gatewayHttpClient.get(uri, headers: headers),
      };
    }, retryPrimaryOnFailure: method == 'GET');
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final error = _tryDecodeJsonObject(response.body)?['error']?.toString();
      final message = switch (error) {
        'schedule_version_conflict' => ProtocolText.current(
          '任务已被修改。请返回任务详情刷新，再核对后保存。',
        ),
        'schedule_not_found' => ProtocolText.current('任务已被删除或不在当前空间。'),
        'schedule_run_not_found' => ProtocolText.current('这条执行记录已被清理或不在当前空间。'),
        'schedule_timezone_invalid' => ProtocolText.current(
          '时区无效，请填写 IANA 时区，例如 Asia/Shanghai。',
        ),
        'schedule_cron_expression_invalid' => ProtocolText.current(
          'Cron 规则无效，请检查后重试。',
        ),
        'schedule_once_must_be_future' => ProtocolText.current('执行时间必须晚于当前时间。'),
        'schedule_once_time_invalid' => ProtocolText.current('执行时间无效，请重新选择。'),
        'schedule_interval_too_short' => ProtocolText.current('执行间隔不能少于 5 分钟。'),
        'schedule_interval_too_long' => ProtocolText.current('执行间隔不能超过一年。'),
        'schedule_interval_invalid' => ProtocolText.current('执行间隔无效，请重新填写。'),
        'schedule_expiry_invalid' => ProtocolText.current(
          '截止时间无效，请填写含时区的时间，例如 2027-01-01T09:00:00+08:00。',
        ),
        'schedule_expiry_must_be_future' => ProtocolText.current(
          '截止时间必须晚于当前时间。',
        ),
        'schedule_target_session_not_resumable' => ProtocolText.current(
          '目标会话无法继续，请重新选择可继续的会话。',
        ),
        'schedule_target_session_required' => ProtocolText.current(
          '请选择会话巡检的目标会话。',
        ),
        'schedule_workspace_required' => ProtocolText.current(
          '请填写 Gateway 上的工作目录。',
        ),
        'schedule_heartbeat_provider_fixed' => ProtocolText.current(
          '会话巡检需要沿用目标会话的 Provider，请重新选择目标会话。',
        ),
        'schedule_cron_has_no_future_run' => ProtocolText.current(
          '此规则没有未来的执行时间，请调整规则。',
        ),
        _ => null,
      };
      if (message != null) {
        throw GatewayApiException(
          message: message,
          code: error,
          statusCode: response.statusCode,
        );
      }
      if (response.statusCode == 404 && error == 'not_found') {
        throw GatewayApiException(
          message: ProtocolText.current('当前 Gateway 不支持定时任务管理，请先升级 Gateway。'),
          statusCode: 404,
        );
      }
      throw _responseException(response, ProtocolText.current('定时任务请求失败，请重试。'));
    }
    final data = _tryDecodeJsonObject(response.body);
    if (data == null) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的任务数据无法读取，请重试。'),
      );
    }
    return data;
  }

  Future<List<ScheduleItemModel>> fetchSchedules(
    AuthConfig config, {
    String? targetBotId,
    String? targetGroupId,
    String? executionMode,
    String? status,
    int limit = 100,
  }) async {
    final query = <String, String>{
      'limit': limit.toString(),
      if ((targetBotId?.trim() ?? '').isNotEmpty)
        'targetBotId': targetBotId!.trim(),
      if ((targetGroupId?.trim() ?? '').isNotEmpty)
        'targetGroupId': targetGroupId!.trim(),
      if ((executionMode?.trim() ?? '').isNotEmpty)
        'executionMode': executionMode!.trim(),
      if ((status?.trim() ?? '').isNotEmpty) 'status': status!.trim(),
    };
    final data = await scheduleRequest(config, '/schedules', query: query);
    final items = data['items'];
    if (items is! List) return const [];
    return items
        .whereType<Map>()
        .map((item) => ScheduleItemModel.fromJson(item.cast<String, dynamic>()))
        .where((item) => item.id.isNotEmpty)
        .take(limit)
        .toList(growable: false);
  }

  Future<ScheduleOptionsFullModel> fetchScheduleOptionsFull(
    AuthConfig config,
  ) async {
    final data = await scheduleRequest(config, '/schedule-options');
    return ScheduleOptionsFullModel.fromJson(data);
  }

  Future<ScheduleItemModel?> createSchedule(
    AuthConfig config,
    ScheduleMutationInput input,
  ) async {
    final data = await scheduleRequest(
      config,
      '/schedules',
      method: 'POST',
      body: {'input': input.toPayloadInput()},
    );
    final raw = data['schedule'];
    return raw is Map
        ? ScheduleItemModel.fromJson(raw.cast<String, dynamic>())
        : null;
  }

  Future<ScheduleItemModel?> updateSchedule(
    AuthConfig config, {
    required String scheduleId,
    required int expectedVersion,
    required ScheduleMutationInput input,
  }) async {
    final data = await scheduleRequest(
      config,
      '/schedules/${Uri.encodeComponent(scheduleId)}',
      method: 'PUT',
      body: {
        'expectedVersion': expectedVersion,
        'input': input.toPayloadInput(),
      },
    );
    final raw = data['schedule'];
    return raw is Map
        ? ScheduleItemModel.fromJson(raw.cast<String, dynamic>())
        : null;
  }

  Future<void> triggerScheduleAction(
    AuthConfig config, {
    required String scheduleId,
    required String action,
    required int expectedVersion,
  }) async {
    await scheduleRequest(
      config,
      '/schedules/${Uri.encodeComponent(scheduleId)}/$action',
      method: 'POST',
      body: {'expectedVersion': expectedVersion},
    );
  }

  Future<void> deleteSchedule(
    AuthConfig config, {
    required String scheduleId,
    required int expectedVersion,
  }) async {
    await scheduleRequest(
      config,
      '/schedules/${Uri.encodeComponent(scheduleId)}',
      method: 'DELETE',
      body: {'expectedVersion': expectedVersion},
    );
  }

  Future<List<ScheduleRunItemModel>> fetchScheduleRuns(
    AuthConfig config, {
    String? scheduleId,
    int limit = 30,
  }) async {
    final query = <String, String>{
      'limit': limit.toString(),
      if ((scheduleId?.trim() ?? '').isNotEmpty)
        'scheduleId': scheduleId!.trim(),
    };
    final data = await scheduleRequest(config, '/schedule-runs', query: query);
    final items = data['items'];
    if (items is! List) return const [];
    return items
        .whereType<Map>()
        .map(
          (item) => ScheduleRunItemModel.fromJson(item.cast<String, dynamic>()),
        )
        .where((item) => item.id.isNotEmpty)
        .take(limit)
        .toList(growable: false);
  }

  Future<ScheduleRunDetailsModel> fetchScheduleRunDetails(
    AuthConfig config,
    String runId,
  ) async {
    final data = await scheduleRequest(
      config,
      '/schedule-runs/${Uri.encodeComponent(runId)}/details',
    );
    return ScheduleRunDetailsModel.fromJson(data);
  }

  Future<List<NotificationChannelModel>> fetchNotificationChannels(
    AuthConfig config,
  ) async {
    final data = await scheduleRequest(config, '/notification-channels');
    final list = data['channels'];
    if (list is! List) return const [];
    return list
        .whereType<Map>()
        .map(
          (item) =>
              NotificationChannelModel.fromJson(item.cast<String, dynamic>()),
        )
        .where((item) => item.id.isNotEmpty)
        .toList(growable: false);
  }

  Future<void> triggerNotificationChannelAction(
    AuthConfig config, {
    required String channelId,
    required String action,
  }) async {
    await scheduleRequest(
      config,
      '/notification-channels/${Uri.encodeComponent(channelId)}/$action',
      method: 'POST',
      body: const {},
    );
  }

  Future<void> deleteNotificationChannel(
    AuthConfig config,
    String channelId,
  ) async {
    await scheduleRequest(
      config,
      '/notification-channels/${Uri.encodeComponent(channelId)}',
      method: 'DELETE',
    );
  }

  Future<List<ChannelPluginModel>> fetchChannelPlugins(
    AuthConfig config,
  ) async {
    final data = await scheduleRequest(config, '/channel-plugins');
    final list = data['plugins'];
    if (list is! List) return const [];
    return list
        .whereType<Map>()
        .map(
          (item) => ChannelPluginModel.fromJson(item.cast<String, dynamic>()),
        )
        .where((item) => item.id.isNotEmpty)
        .toList(growable: false);
  }

  Future<void> triggerChannelPluginAction(
    AuthConfig config, {
    required String pluginId,
    required String action,
  }) async {
    await scheduleRequest(
      config,
      '/channel-plugins/${Uri.encodeComponent(pluginId)}/$action',
      method: 'POST',
      body: const {},
    );
  }
}
