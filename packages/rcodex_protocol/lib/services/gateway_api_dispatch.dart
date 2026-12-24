part of 'gateway_api.dart';

extension DispatchGatewayApi on GatewayApi {
  Future<List<BotGroupDispatchTargetSummary>> listTaskBotDispatchGroups(
    AuthConfig config,
    String botId,
  ) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}/chat/dispatch-groups',
      cacheGet: false,
    );
    return (data['items'] as List)
        .whereType<Map>()
        .map(BotGroupDispatchTargetSummary.fromJson)
        .where((g) => g.groupId.isNotEmpty && g.name.isNotEmpty)
        .toList();
  }

  Future<
    ({TaskBotDispatchReceipt dispatch, TaskBotGroupDispatchProposal? proposal})
  >
  dispatchTaskBotChatToGroup(
    AuthConfig config,
    String botId, {
    String? threadId,
    String? proposalId,
    required String groupId,
    required String content,
    required String sourceMessageId,
    required String idempotencyKey,
    List<String> mentions = const [],
    List<TaskBotGroupDispatchAttachmentSource> attachments = const [],
    String deliveryMode = 'auto',
    bool autoCallback = true,
    bool wakeSourceBot = true,
  }) async {
    final chat = threadId == null || threadId.isEmpty
        ? 'chat'
        : 'chats/${Uri.encodeComponent(threadId)}';
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}/$chat/dispatch-to-group',
      method: 'POST',
      body: {
        if (proposalId != null) 'proposalId': proposalId,
        'groupId': groupId,
        'content': content,
        'sourceMessageId': sourceMessageId,
        'idempotencyKey': idempotencyKey,
        'mentions': mentions,
        'attachments': attachments.map((a) => a.toJson()).toList(),
        'deliveryMode': deliveryMode,
        'autoCallback': autoCallback,
        'wakeSourceBot': autoCallback && wakeSourceBot,
      },
    );
    return (
      dispatch: TaskBotDispatchReceipt.fromJson(data['dispatch']),
      proposal: data['proposal'] is Map
          ? TaskBotGroupDispatchProposal.fromJson(data['proposal'])
          : null,
    );
  }

  Future<TaskBotGroupDispatchProposal> cancelTaskBotGroupDispatchProposal(
    AuthConfig config,
    String botId,
    String proposalId, {
    String? threadId,
  }) async {
    final data = await _taskBotRequest(
      config,
      '/taskbots/${Uri.encodeComponent(botId)}/chat/group-dispatches/${Uri.encodeComponent(proposalId)}/cancel',
      method: 'POST',
      query: threadId == null || threadId.isEmpty
          ? null
          : {'threadId': threadId},
    );
    return TaskBotGroupDispatchProposal.fromJson(data['proposal']);
  }

  Future<Map<int, BotGroupCallbackTaskSummary>> fetchBotGroupCallbackTasks(
    AuthConfig config,
    String groupId,
  ) async {
    final data = await _taskBotRequest(
      config,
      '/botgroups/task-board',
      query: {
        'groupId': groupId,
        'range': '7d',
        'includeIgnored': '1',
        'limitPerColumn': '100',
      },
      cacheGet: false,
    );
    return indexCallbackTasks(groupId, data['tasks']);
  }

  Future<({BotGroupCallbackReceipt callback, BotGroupTaskCallbackState state})>
  triggerBotGroupTaskCallback(
    AuthConfig config,
    String groupId, {
    String? taskId,
    int? messageSeq,
    String? summary,
    bool? wakeSourceBot,
    bool? force,
  }) async {
    final data = await _taskBotRequest(
      config,
      '/botgroups/${Uri.encodeComponent(groupId)}/task-callback',
      method: 'POST',
      body: {
        if (taskId != null) 'taskId': taskId,
        if (messageSeq != null) 'messageSeq': messageSeq,
        if (summary != null) 'summary': summary,
        if (wakeSourceBot != null) 'wakeSourceBot': wakeSourceBot,
        if (force != null) 'force': force,
      },
    );
    return (
      callback: BotGroupCallbackReceipt.fromJson(data['callback']),
      state: BotGroupTaskCallbackState.fromJson(data['taskCallbackState']),
    );
  }
}
