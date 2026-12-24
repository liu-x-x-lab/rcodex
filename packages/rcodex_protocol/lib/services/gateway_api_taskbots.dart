part of 'gateway_api.dart';

extension TaskBotsGatewayApi on GatewayApi {
  Future<Map<String, dynamic>> _taskBotRequest(
    AuthConfig config,
    String path, {
    String method = 'GET',
    Map<String, String>? query,
    Map<String, dynamic>? body,
    bool cacheGet = true,
  }) async {
    final http.Response response;
    if (method == 'GET' && cacheGet) {
      response = await _getWithEtagCache(
        config,
        path,
        queryParameters: query,
        persist: path == '/taskbots',
      );
    } else {
      response = await _withResolvedConfig(config, (effective) {
        final uri = GatewayEndpoint.buildHttpUri(
          effective,
          path,
          queryParameters: query,
        );
        final headers = _headers(effective);
        return switch (method) {
          'POST' => _gatewayHttpClient.post(
            uri,
            headers: headers,
            body: jsonEncode(body ?? const <String, dynamic>{}),
          ),
          'PUT' => _gatewayHttpClient.put(
            uri,
            headers: headers,
            body: jsonEncode(body ?? const <String, dynamic>{}),
          ),
          'DELETE' => _gatewayHttpClient.delete(uri, headers: headers),
          _ => _gatewayHttpClient.get(uri, headers: headers),
        };
      }, retryPrimaryOnFailure: false);
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      final decoded = _tryDecodeJsonObject(response.body);
      final errorCode = decoded?['error']?.toString();
      if (response.statusCode == 404 &&
          (errorCode == 'not_found' || errorCode == null)) {
        throw GatewayApiException(
          message: ProtocolText.current('当前 Gateway 暂不支持智能体功能，请先升级 Gateway。'),
          code: 'taskbot_unsupported',
          statusCode: 404,
        );
      }
      throw _responseException(
        response,
        ProtocolText.current('智能体请求失败，请稍后重试。'),
      );
    }

    final data = _tryDecodeJsonObject(response.body);
    if (data == null) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的智能体数据格式异常，请稍后重试。'),
      );
    }
    return data;
  }

  Future<List<TaskBotModel>> fetchTaskBots(AuthConfig config) async {
    final data = await _taskBotRequest(config, '/taskbots');
    final rawList = data['bots'];
    if (rawList is! List) return const [];
    final bots = sortTaskBotsLikeConsole(
      rawList
          .whereType<Map<String, dynamic>>()
          .map(TaskBotModel.fromJson)
          .toList(growable: false),
    );
    unawaited(environment.avatarCache?.saveBotAvatarsFromBots(config, bots));
    return bots;
  }

  Future<TaskBotModel> fetchTaskBot(AuthConfig config, String botId) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}',
      cacheGet: false,
    );
    return _readTaskBot(data);
  }

  Future<TaskBotModel> pinTaskBot(AuthConfig config, String botId) =>
      _setTaskBotPinned(config, botId, true);

  Future<TaskBotModel> unpinTaskBot(AuthConfig config, String botId) =>
      _setTaskBotPinned(config, botId, false);

  Future<TaskBotModel> _setTaskBotPinned(
    AuthConfig config,
    String botId,
    bool pinned,
  ) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}/${pinned ? 'pin' : 'unpin'}',
      method: 'POST',
    );
    final bot = _readTaskBot(data);
    if (bot.id != botId || bot.isPinned != pinned) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回了无法识别的置顶结果。'),
      );
    }
    return bot;
  }

  Future<TaskBotModel> updateTaskBotSettings(
    AuthConfig config,
    String botId,
    Map<String, dynamic> changes,
  ) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}',
      method: 'PUT',
      body: changes,
    );
    return _readTaskBot(data);
  }

  Future<TaskBotModel> updateTaskBotAvatarState(
    AuthConfig config,
    String botId,
    String state,
    TaskBotAvatarStateMedia? media,
  ) async {
    final updated = await updateTaskBotSettings(config, botId, {
      'avatar': {
        'states': {state: media?.toJson()},
      },
    });
    unawaited(
      environment.avatarCache?.putBotAvatar(config, botId, updated.avatar),
    );
    return updated;
  }

  Future<Map<String, dynamic>> fetchTaskBotWebhookSettings(
    AuthConfig config,
    String botId,
  ) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}',
      cacheGet: false,
    );
    _readTaskBot(data);
    return data['bot'] as Map<String, dynamic>;
  }

  Future<String> rotateTaskBotHookToken(AuthConfig config, String botId) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}/hook-token/rotate',
      method: 'POST',
    );
    final token = data['hookToken'];
    if (token is String && token.isNotEmpty) return token;
    throw const FormatException();
  }

  Future<List<Map<String, dynamic>>> fetchRecentTaskBotWebhookTasks(
    AuthConfig config,
    String botId,
  ) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}/tasks',
      query: const {'limit': '8'},
      cacheGet: false,
    );
    final tasks = data['items'];
    return tasks is List
        ? tasks.whereType<Map<String, dynamic>>().take(8).toList()
        : const [];
  }

  Future<Map<String, dynamic>> fetchTaskBotWebhookTask(
    AuthConfig config,
    String botId,
    String taskId,
  ) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}/tasks/${Uri.encodeComponent(taskId)}',
      cacheGet: false,
    );
    final task = data['task'];
    if (task is Map<String, dynamic>) return task;
    throw const FormatException();
  }

  Future<bool> sendTaskBotWebhook(
    AuthConfig config,
    String botId, {
    String? taskId,
    String? url,
  }) async {
    final path = taskId == null
        ? 'webhook/test'
        : 'tasks/${Uri.encodeComponent(taskId)}/webhook/replay';
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}/$path',
      method: 'POST',
      body: taskId == null && url != null ? {'url': url} : null,
    );
    return data['ok'] == true;
  }

  TaskBotModel _readTaskBot(Map<String, dynamic> data) {
    final raw = data['bot'];
    if (raw is! Map<String, dynamic> ||
        raw['id'] is! String ||
        (raw['id'] as String).isEmpty) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的智能体数据格式异常，请稍后重试。'),
      );
    }
    return TaskBotModel.fromJson(raw);
  }

  Future<List<TaskBotAvailableSkillModel>> fetchAvailableTaskBotSkills(
    AuthConfig config, {
    bool forceRefresh = false,
  }) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/skills',
      query: forceRefresh ? const {'refresh': '1'} : null,
    );
    final rawList = data['skills'];
    if (rawList is! List) return const [];
    return rawList
        .whereType<Map<String, dynamic>>()
        .map(TaskBotAvailableSkillModel.fromJson)
        .where((s) => s.id.isNotEmpty)
        .toList(growable: false);
  }

  Future<TaskBotModel> updateTaskBotTags(
    AuthConfig config,
    String botId,
    List<String> tags,
  ) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}',
      method: 'PUT',
      body: {'tags': tags.isEmpty ? null : tags},
    );
    final bot = TaskBotModel.fromJson(data['bot'] as Map<String, dynamic>);
    if (bot.id != botId) throw const FormatException('智能体标签响应不匹配');
    return bot;
  }

  Future<TaskBotModel> updateTaskBotSkills(
    AuthConfig config,
    String botId,
    List<TaskBotSkillBindingModel> skills,
  ) async {
    final encoded = Uri.encodeComponent(botId);
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encoded',
      method: 'PUT',
      body: {'skills': skills.map((s) => s.toJson()).toList(growable: false)},
    );
    return TaskBotModel.fromJson(
      (data['bot'] as Map<String, dynamic>?) ?? const {},
    );
  }

  Future<Map<String, dynamic>> fetchTaskBotProcess(
    AuthConfig config,
    String botId,
    String turnId,
    int after,
  ) => _taskBotRequest(
    config,
    '/taskbots/${Uri.encodeComponent(botId)}/chat/process',
    query: {'turnId': turnId, 'after': '$after', 'limit': '100'},
  );

  Future<TaskBotPrimaryChatView> fetchTaskBotChat(
    AuthConfig config,
    String botId, {
    int? limit,
    String? beforeMessageId,
    String? afterMessageId,
  }) async {
    final encoded = Uri.encodeComponent(botId);
    final query = <String, String>{
      if (limit != null && limit > 0) 'limit': '$limit',
      if (beforeMessageId != null && beforeMessageId.trim().isNotEmpty)
        'beforeMessageId': beforeMessageId.trim(),
      if (afterMessageId != null && afterMessageId.trim().isNotEmpty)
        'afterMessageId': afterMessageId.trim(),
    };
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encoded/chat',
      query: query.isEmpty ? null : query,
    );
    return TaskBotPrimaryChatView.fromJson(data);
  }

  Future<TaskBotModel> updateTaskBotRuntime(
    AuthConfig config,
    String botId, {
    required String provider,
    String? providerConfigId,
    String? model,
    String? reasoningEffort,
  }) async {
    final encoded = Uri.encodeComponent(botId);
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encoded',
      method: 'PUT',
      body: {
        'provider': provider,
        'providerConfigId': (providerConfigId?.trim().isNotEmpty ?? false)
            ? providerConfigId!.trim()
            : null,
        'model': (model?.trim().isNotEmpty ?? false) ? model!.trim() : null,
        'reasoningEffort': (reasoningEffort?.trim().isNotEmpty ?? false)
            ? reasoningEffort!.trim()
            : null,
      },
    );
    return TaskBotModel.fromJson(
      (data['bot'] as Map<String, dynamic>?) ?? const {},
    );
  }

  Future<List<SessionAttachmentModel>> uploadTaskBotAttachments(
    AuthConfig config, {
    required String botId,
    required List<PendingSessionAttachmentModel> files,
  }) {
    final encodedBotId = Uri.encodeComponent(botId);
    return _uploadMultipartAttachments(
      config,
      path: '/taskbots/$encodedBotId/attachments',
      files: files,
      failureMessage: ProtocolText.current('附件上传失败'),
      invalidPayloadMessage: ProtocolText.current('网关返回了无法识别的附件上传结果。'),
    );
  }

  Future<DownloadedSessionFile> downloadTaskBotAttachment(
    AuthConfig config, {
    required String botId,
    required String attachmentId,
    required String fileName,
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
  }) {
    final encodedBotId = Uri.encodeComponent(botId);
    final encodedAttachmentId = Uri.encodeComponent(attachmentId);
    return _downloadGatewayBinary(
      config,
      path: '/taskbots/$encodedBotId/attachments/$encodedAttachmentId',
      fileName: fileName,
      cancellation: cancellation,
      onProgress: onProgress,
    );
  }

  Future<TaskBotChatThread> sendTaskBotChatMessage(
    AuthConfig config,
    String botId, {
    required String content,
    List<SessionAttachmentModel> attachments = const [],
    String? provider,
    String? providerConfigId,
    String? model,
    String? reasoningEffort,
  }) async {
    final encoded = Uri.encodeComponent(botId);
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encoded/chat/messages',
      method: 'POST',
      body: {
        'content': content,
        if (attachments.isNotEmpty)
          'attachments': attachments
              .map((item) => item.toJson())
              .toList(growable: false),
        if (provider != null && provider.trim().isNotEmpty)
          'provider': provider.trim(),
        if (providerConfigId != null)
          'providerConfigId': providerConfigId.trim().isEmpty
              ? null
              : providerConfigId.trim(),
        if (model != null) 'model': model.trim().isEmpty ? null : model.trim(),
        if (reasoningEffort != null)
          'reasoningEffort': reasoningEffort.trim().isEmpty
              ? null
              : reasoningEffort.trim(),
      },
    );
    final threadMap = <String, dynamic>{
      ...?((data['thread'] is Map<String, dynamic>)
          ? data['thread'] as Map<String, dynamic>
          : null),
      if (data['deliveryMode'] != null) 'deliveryMode': data['deliveryMode'],
      if (data['deliveredMode'] != null) 'deliveredMode': data['deliveredMode'],
      if (data['steered'] != null) 'steered': data['steered'],
      if (data['queued'] != null) 'queued': data['queued'],
      if (data['reason'] != null) 'reason': data['reason'],
      if (data['queueReason'] != null) 'queueReason': data['queueReason'],
      if (data['queuedCount'] != null) 'queuedCount': data['queuedCount'],
      if (data['pendingQueueCount'] != null)
        'pendingQueueCount': data['pendingQueueCount'],
    };
    return TaskBotChatThread.fromJson(threadMap);
  }

  Future<TaskBotInterruptResult> interruptTaskBotChat(
    AuthConfig config,
    String botId,
  ) async {
    final encoded = Uri.encodeComponent(botId);
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encoded/chat/interrupt',
      method: 'POST',
    );
    return TaskBotInterruptResult.fromJson(data);
  }

  Future<void> clearTaskBotChat(AuthConfig config, String botId) async {
    final encoded = Uri.encodeComponent(botId);
    await _taskBotRequest(config, '/taskbots/$encoded/chat', method: 'DELETE');
  }

  Future<void> resolveTaskBotChatApproval(
    AuthConfig config,
    String botId,
    String approvalId, {
    required String decision,
  }) async {
    final encodedBot = Uri.encodeComponent(botId);
    final encodedApproval = Uri.encodeComponent(approvalId);
    await _taskBotRequest(
      config,
      '/taskbots/$encodedBot/chat/approvals/$encodedApproval',
      method: 'POST',
      body: {'decision': decision},
    );
  }

  Future<InputRequestModel> resolveTaskBotChatInput(
    AuthConfig config,
    String botId,
    String requestId, {
    required Map<String, List<String>> answers,
    String? submissionId,
    List<String> skippedQuestionIds = const [],
    bool continueAfterTurn = false,
    bool cancel = false,
  }) async {
    final encodedBot = Uri.encodeComponent(botId);
    final encodedRequest = Uri.encodeComponent(requestId);
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encodedBot/chat/inputs/$encodedRequest/resolve',
      method: 'POST',
      body: {
        'answers': answers,
        'submissionId': ?submissionId,
        'skippedQuestionIds': skippedQuestionIds,
        'continueAfterTurn': continueAfterTurn,
        if (cancel) 'cancel': true,
      },
    );
    return InputRequestModel.fromJson(
      (data['request'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
  }

  Future<InputRequestModel> resolveTaskBotTaskInput(
    AuthConfig config,
    String botId,
    String taskId,
    String requestId, {
    required Map<String, List<String>> answers,
    String? submissionId,
    List<String> skippedQuestionIds = const [],
    bool continueAfterTurn = false,
    bool cancel = false,
  }) async {
    final encodedBot = Uri.encodeComponent(botId);
    final encodedTask = Uri.encodeComponent(taskId);
    final encodedRequest = Uri.encodeComponent(requestId);
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encodedBot/tasks/$encodedTask/inputs/$encodedRequest/resolve',
      method: 'POST',
      body: {
        'answers': answers,
        'submissionId': ?submissionId,
        'skippedQuestionIds': skippedQuestionIds,
        'continueAfterTurn': continueAfterTurn,
        if (cancel) 'cancel': true,
      },
    );
    return InputRequestModel.fromJson(
      (data['request'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
  }

  Future<void> confirmTaskBotTask(
    AuthConfig config,
    String botId,
    String taskId, {
    String? note,
  }) async {
    final encodedBot = Uri.encodeComponent(botId);
    final encodedTask = Uri.encodeComponent(taskId);
    await _taskBotRequest(
      config,
      '/taskbots/$encodedBot/tasks/$encodedTask/confirm',
      method: 'POST',
      body: {if (note != null && note.trim().isNotEmpty) 'note': note.trim()},
    );
  }

  Future<void> reviseTaskBotTask(
    AuthConfig config,
    String botId,
    String taskId, {
    required String note,
  }) async {
    final encodedBot = Uri.encodeComponent(botId);
    final encodedTask = Uri.encodeComponent(taskId);
    await _taskBotRequest(
      config,
      '/taskbots/$encodedBot/tasks/$encodedTask/revise',
      method: 'POST',
      body: {'note': note.trim()},
    );
  }

  Future<void> cancelTaskBotTask(
    AuthConfig config,
    String botId,
    String taskId,
  ) async {
    final encodedBot = Uri.encodeComponent(botId);
    final encodedTask = Uri.encodeComponent(taskId);
    await _taskBotRequest(
      config,
      '/taskbots/$encodedBot/tasks/$encodedTask/cancel',
      method: 'POST',
    );
  }

  Future<void> resolveTaskBotTaskApproval(
    AuthConfig config,
    String botId,
    String taskId,
    String approvalId, {
    required String decision,
  }) async {
    final encodedBot = Uri.encodeComponent(botId);
    final encodedTask = Uri.encodeComponent(taskId);
    final encodedApproval = Uri.encodeComponent(approvalId);
    await _taskBotRequest(
      config,
      '/taskbots/$encodedBot/tasks/$encodedTask/approvals/$encodedApproval',
      method: 'POST',
      body: {'decision': decision},
    );
  }

  Future<TaskBotCoreFiles> fetchTaskBotCoreFiles(
    AuthConfig config,
    String botId,
  ) async {
    final encoded = Uri.encodeComponent(botId);
    final data = await _taskBotRequest(config, '/taskbots/$encoded/files');
    return TaskBotCoreFiles.fromJson(
      (data['files'] as Map<String, dynamic>?) ?? const {},
    );
  }

  Future<void> saveTaskBotCoreFiles(
    AuthConfig config,
    String botId, {
    String? identity,
    String? soul,
    String? memory,
    String? heartbeat,
  }) async {
    final encoded = Uri.encodeComponent(botId);
    await _taskBotRequest(
      config,
      '/taskbots/$encoded/files',
      method: 'PUT',
      body: {
        'identity': ?identity,
        'soul': ?soul,
        'memory': ?memory,
        'heartbeat': ?heartbeat,
      },
    );
  }

  Future<TaskBotHeartbeatView> fetchTaskBotHeartbeat(
    AuthConfig config,
    String botId,
  ) async {
    final encoded = Uri.encodeComponent(botId);
    final data = await _taskBotRequest(config, '/taskbots/$encoded/heartbeat');
    return TaskBotHeartbeatView.fromJson(data);
  }

  Future<TaskBotModel> updateTaskBotHeartbeat(
    AuthConfig config,
    String botId,
    TaskBotHeartbeatConfig heartbeat,
  ) async {
    final encoded = Uri.encodeComponent(botId);
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encoded',
      method: 'PUT',
      body: {'heartbeat': heartbeat.toJson()},
    );
    return TaskBotModel.fromJson(
      (data['bot'] as Map<String, dynamic>?) ?? const {},
    );
  }

  Future<TaskBotHeartbeatView> runTaskBotHeartbeatNow(
    AuthConfig config,
    String botId,
  ) async {
    final encoded = Uri.encodeComponent(botId);
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encoded/heartbeat/run-once',
      method: 'POST',
    );
    return TaskBotHeartbeatView.fromJson(data);
  }

  Future<Map<String, dynamic>> extractTaskBotMemory(
    AuthConfig config,
    String botId,
  ) {
    final encoded = Uri.encodeComponent(botId);
    return _taskBotRequest(
      config,
      '/taskbots/$encoded/memory/extract',
      method: 'POST',
    );
  }

  Future<Map<String, dynamic>> extractTaskBotPersona(
    AuthConfig config,
    String botId,
  ) {
    final encoded = Uri.encodeComponent(botId);
    return _taskBotRequest(
      config,
      '/taskbots/$encoded/persona/extract',
      method: 'POST',
    );
  }

  Future<void> triggerTaskBotPersonaBootstrap(
    AuthConfig config,
    String botId, {
    required String action,
  }) async {
    final encoded = Uri.encodeComponent(botId);
    await _taskBotRequest(
      config,
      '/taskbots/$encoded/persona/bootstrap',
      method: 'POST',
      body: {'action': action},
    );
  }

  Future<List<TaskBotPresetAvatarModel>> fetchTaskBotPresetAvatars(
    AuthConfig config,
  ) async {
    final data = await _taskBotRequest(config, '/taskbots/preset-avatars');
    final raw = data['avatars'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map>()
        .map(
          (e) => TaskBotPresetAvatarModel.fromJson(e.cast<String, dynamic>()),
        )
        .toList(growable: false);
  }

  Future<UploadedTaskBotAvatarMediaModel> uploadTaskBotAvatarMedia(
    AuthConfig config, {
    required Uint8List bytes,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effective, '/taskbots/avatar-media'),
        headers: _headers(effective),
        body: jsonEncode({'dataBase64': base64Encode(bytes)}),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 45),
    );
    if (response.statusCode != 201 && response.statusCode != 200) {
      throw _responseException(response, ProtocolText.current('上传智能体头像失败'));
    }
    final data = _tryDecodeJsonObject(response.body);
    if (data == null || data['mediaUrl'] is! String) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的头像上传结果格式异常。'),
      );
    }
    return UploadedTaskBotAvatarMediaModel.fromJson(data);
  }

  Future<Uint8List?> fetchTaskBotAvatarMediaBytes(
    AuthConfig config,
    String relativePath,
  ) async {
    final normalized = normalizeGatewayAvatarMediaPath(relativePath);
    if (normalized == null) return null;
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effective, normalized),
        headers: _authHeaders(effective),
      ),
      retryPrimaryOnFailure: true,
    );
    if (response.statusCode < 200 || response.statusCode >= 300) {
      return null;
    }
    final bytes = response.bodyBytes;
    return bytes.isEmpty ? null : bytes;
  }

  Future<TaskBotModel> updateTaskBotAvatar(
    AuthConfig config,
    String botId,
    TaskBotAvatarConfig avatar,
  ) async {
    final encoded = Uri.encodeComponent(botId);
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encoded',
      method: 'PUT',
      body: {'avatar': avatar.toJson()},
    );
    final updated = TaskBotModel.fromJson(
      (data['bot'] as Map<String, dynamic>?) ?? const {},
    );
    if (updated.id.isNotEmpty) {
      unawaited(
        environment.avatarCache?.putBotAvatar(
          config,
          updated.id,
          updated.avatar,
        ),
      );
    }
    return updated;
  }

  Future<TaskBotWorklogsQueryResultModel> fetchTaskBotWorklogs(
    AuthConfig config,
    String botId, {
    String? date,
    String? source,
    int limit = 100,
  }) async {
    final encoded = Uri.encodeComponent(botId);
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encoded/worklogs',
      query: {
        if (date != null && date.trim().isNotEmpty) 'date': date.trim(),
        if (source != null && source.trim().isNotEmpty) 'source': source.trim(),
        'limit': '$limit',
      },
    );
    return TaskBotWorklogsQueryResultModel.fromJson(data);
  }

  Future<TaskBotDirectoryListingModel> fetchTaskBotWorkspaceFiles(
    AuthConfig config,
    String botId, {
    TaskBotFileScope scope = TaskBotFileScope.workspace,
    String path = '',
  }) async {
    final encoded = Uri.encodeComponent(botId);
    final data = await _taskBotRequest(
      config,
      '/taskbots/$encoded/workspace-files',
      query: {
        'scope': scope.wireValue,
        if (path.trim().isNotEmpty) 'path': path.trim(),
      },
    );
    if (data['listing'] is! Map) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的工作区目录格式异常。'),
      );
    }
    return TaskBotDirectoryListingModel.fromJson(
      (data['listing'] as Map).cast<String, dynamic>(),
    );
  }

  /// 创建新智能体（复用 Gateway `POST /taskbots`，若带 `roleTemplateId` 会由服务端注入静态知识/推荐技能）。
  Future<TaskBotCreateResult> createTaskBot(
    AuthConfig config,
    TaskBotCreatePayload payload,
  ) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots',
      method: 'POST',
      body: payload.toJson(),
    );
    if (data['bot'] is! Map) {
      throw GatewayApiException(
        message: '网关返回的智能体数据格式异常，请稍后重试。',
      );
    }
    return TaskBotCreateResult.fromJson(data);
  }

  /// 根据用户自然语言描述生成智能体配置草稿（对齐 `POST /taskbots/ai-draft`，支持用户主动取消）。
  Future<TaskBotAiDraftResult> generateTaskBotAiDraft(
    AuthConfig config, {
    required String prompt,
    String? workspacePath,
    String? provider,
    String? providerConfigId,
    String? model,
    String? reasoningEffort,
    TaskBotAiDraftCancellation? cancellation,
  }) async {
    if (cancellation?.isCancelled == true) {
      throw const TaskBotAiDraftCancelledException();
    }
    final cancelCompleter = Completer<http.Response>();
    void onCancelled() {
      if (!cancelCompleter.isCompleted) {
        cancelCompleter.completeError(const TaskBotAiDraftCancelledException());
      }
    }

    cancellation?.addListener(onCancelled);
    try {
      final requestFuture = _withResolvedConfig(
        config,
        (effective) => _gatewayHttpClient.post(
          GatewayEndpoint.buildHttpUri(effective, '/taskbots/ai-draft'),
          headers: _headers(effective),
          body: jsonEncode({
            'prompt': prompt.trim(),
            if (workspacePath != null && workspacePath.trim().isNotEmpty)
              'workspacePath': workspacePath.trim(),
            if (provider != null && provider.trim().isNotEmpty)
              'provider': provider.trim(),
            if (providerConfigId != null && providerConfigId.trim().isNotEmpty)
              'providerConfigId': providerConfigId.trim(),
            if (model != null && model.trim().isNotEmpty) 'model': model.trim(),
            if (reasoningEffort != null && reasoningEffort.trim().isNotEmpty)
              'reasoningEffort': reasoningEffort.trim(),
          }),
        ),
        retryPrimaryOnFailure: false,
        timeout: const Duration(seconds: 60),
      );
      final response = await Future.any<http.Response>([
        requestFuture,
        cancelCompleter.future,
      ]);
      if (cancellation?.isCancelled == true) {
        throw const TaskBotAiDraftCancelledException();
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw _responseException(response, 'AI 生成智能体配置失败');
      }
      final data = _tryDecodeJsonObject(response.body);
      if (data == null || data['draft'] is! Map) {
        throw GatewayApiException(
          message: '网关返回的 AI 配置草稿格式异常，请稍后重试。',
        );
      }
      return TaskBotAiDraftResult.fromJson(data);
    } finally {
      cancellation?.removeListener(onCancelled);
    }
  }

  /// 拉取角色模板列表（对齐 Gateway `GET /templates/roles`）。
  Future<List<taskbot_creation.RoleTemplateSummaryModel>> fetchRoleTemplates(
    AuthConfig config, {
    String? source,
    String? category,
    String? query,
  }) async {
    final params = <String, String>{
      if (source != null && source.trim().isNotEmpty && source != 'all')
        'source': source.trim(),
      if (category != null && category.trim().isNotEmpty && category != 'all')
        'category': category.trim(),
      if (query != null && query.trim().isNotEmpty) 'q': query.trim(),
    };
    final response = await _getWithEtagCache(
      config,
      '/templates/roles',
      queryParameters: params.isEmpty ? null : params,
    );
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw _responseException(response, '加载角色模板列表失败');
    }
    final data = _tryDecodeJsonObject(response.body);
    if (data == null) {
      throw GatewayApiException(
        message: '网关返回的角色模板数据格式异常，请稍后重试。',
      );
    }
    final rawRoles = data['roles'];
    if (rawRoles is! List) return const [];
    return rawRoles
        .whereType<Map>()
        .map(
          (item) => taskbot_creation.RoleTemplateSummaryModel.fromJson(
            item.cast<String, dynamic>(),
          ),
        )
        .where((item) => item.id.isNotEmpty)
        .toList(growable: false);
  }

  /// 按 ID 获取角色模板详情（含 `identity` / `soul`）。
  Future<RoleTemplateDetailModel> fetchRoleTemplate(
    AuthConfig config,
    String id,
  ) async {
    final encoded = Uri.encodeComponent(id.trim());
    final response = await _getWithEtagCache(
      config,
      '/templates/roles/$encoded',
    );
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw _responseException(response, '加载角色模板详情失败');
    }
    final data = _tryDecodeJsonObject(response.body);
    final roleMap = data?['role'];
    if (roleMap is! Map) {
      throw GatewayApiException(
        message: '网关返回的角色模板详情格式异常，请稍后重试。',
      );
    }
    return RoleTemplateDetailModel.fromJson(roleMap.cast<String, dynamic>());
  }
}
