part of 'taskbot.dart';

class TaskBotPendingApproval {
  const TaskBotPendingApproval({
    required this.approvalId,
    required this.sessionId,
    required this.summary,
    this.reason,
    this.requestMethod,
    this.itemId,
    this.riskLevel,
    this.cwd,
    this.command,
    this.createdAt,
  });

  final String approvalId;
  final String sessionId;
  final String summary;
  final String? reason;
  final String? requestMethod;
  final String? itemId;
  final String? riskLevel;
  final String? cwd;
  final String? command;
  final String? createdAt;

  factory TaskBotPendingApproval.fromJson(Map<String, dynamic> json) {
    return TaskBotPendingApproval(
      approvalId: (json['approvalId'] ?? json['id'])?.toString() ?? '',
      sessionId: json['sessionId']?.toString() ?? '',
      summary: (json['summary'] ?? json['title'])?.toString() ?? '',
      reason: json['reason']?.toString(),
      requestMethod:
          (json['requestMethod'] ?? json['method'])?.toString() ??
          (json['summary'] == '浏览器任务需要人工接管'
              ? 'computer-use-human-input'
              : null),
      itemId: json['itemId']?.toString(),
      riskLevel: json['riskLevel']?.toString(),
      cwd: json['cwd']?.toString(),
      command: (json['command'] ?? json['description'])?.toString(),
      createdAt: json['createdAt']?.toString(),
    );
  }
}

class TaskBotChatMessage {
  const TaskBotChatMessage({
    this.groupDispatches = const [],
    this.groupCallback,
    this.processTurnId,
    required this.id,
    required this.role,
    required this.content,
    this.deliveryMode,
    this.provider,
    this.model,
    this.reasoningEffort,
    this.usage,
    this.taskId,
    this.taskEvent,
    this.taskTitle,
    this.sourceLabel,
    this.gitBranch,
    this.changedFiles = const [],
    this.attachments = const [],
    this.createdAt,
    this.plan,
  });

  final List<TaskBotGroupDispatchProposal> groupDispatches;
  final TaskBotGroupCallbackMeta? groupCallback;
  final String? processTurnId;
  final String id;
  final String role;
  final String content;
  final String? deliveryMode;
  final String? provider;
  final String? model;
  final String? reasoningEffort;
  final BotGroupMessageUsageModel? usage;
  final String? taskId;
  final String? taskEvent;
  final String? taskTitle;
  final String? sourceLabel;
  final String? gitBranch;
  final List<String> changedFiles;
  final List<SessionAttachmentModel> attachments;
  final String? createdAt;
  final SessionPlanSnapshotModel? plan;

  bool get isUser => role == 'user';

  factory TaskBotChatMessage.fromJson(Map<String, dynamic> json) {
    final rawFiles = json['changedFiles'];
    final rawAttachments = json['attachments'];
    final turnId = json['processTurnId']?.toString().trim();
    return TaskBotChatMessage(
      groupDispatches: _objects(
        json['groupDispatches'],
        TaskBotGroupDispatchProposal.fromJson,
        limit: 3,
      ),
      groupCallback: json['groupCallback'] is Map
          ? TaskBotGroupCallbackMeta.fromJson(json['groupCallback'])
          : null,
      processTurnId: turnId?.isNotEmpty == true ? turnId : null,
      id: json['id']?.toString() ?? '',
      role: json['role']?.toString() ?? 'assistant',
      content: json['content']?.toString() ?? '',
      deliveryMode: json['deliveryMode']?.toString().trim().toLowerCase(),
      provider: json['provider']?.toString(),
      model: json['model']?.toString(),
      reasoningEffort: json['reasoningEffort']?.toString(),
      usage: BotGroupMessageUsageModel.tryParse(json['usage']),
      taskId: json['taskId']?.toString(),
      taskEvent: json['taskEvent']?.toString(),
      taskTitle: json['taskTitle']?.toString(),
      sourceLabel: json['sourceLabel']?.toString(),
      gitBranch: json['gitBranch']?.toString(),
      changedFiles: rawFiles is List
          ? rawFiles
                .map((e) => e.toString())
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : const [],
      attachments: rawAttachments is List
          ? rawAttachments
                .whereType<Map>()
                .map(
                  (item) => SessionAttachmentModel.fromJson(
                    item.cast<String, dynamic>(),
                  ),
                )
                .toList(growable: false)
          : const [],
      createdAt: json['createdAt']?.toString(),
      plan: SessionPlanSnapshotModel.tryParse(json['plan']),
    );
  }
}

class TaskBotChatThread {
  const TaskBotChatThread({
    required this.id,
    required this.botId,
    required this.title,
    this.status = 'idle',
    this.errorMessage,
    this.pendingApproval,
    this.pendingInput,
    this.messages = const [],
    this.deliveryMode,
    this.deliveryReason,
    this.queuedCount = 0,
  });

  final String id;
  final String botId;
  final String title;
  final String status;
  final String? errorMessage;
  final TaskBotPendingApproval? pendingApproval;
  final InputRequestModel? pendingInput;
  final List<TaskBotChatMessage> messages;
  final String? deliveryMode;
  final String? deliveryReason;
  final int queuedCount;

  bool get isBusy =>
      status == 'running' ||
      status == 'waiting_approval' ||
      status == 'waiting_input';

  factory TaskBotChatThread.fromJson(Map<String, dynamic> json) {
    final rawMessages = json['messages'];
    var mode = (json['deliveryMode'] ?? json['deliveredMode'])
        ?.toString()
        .trim();
    if ((mode == null || mode.isEmpty) && json['steered'] == true) {
      mode = 'steered';
    } else if ((mode == null || mode.isEmpty) && json['queued'] == true) {
      mode = 'queued';
    }
    return TaskBotChatThread(
      id: json['id']?.toString() ?? 'primary',
      botId: json['botId']?.toString() ?? '',
      title: json['title']?.toString() ?? '',
      status: json['status']?.toString() ?? 'idle',
      errorMessage: json['errorMessage']?.toString(),
      pendingApproval: json['pendingApproval'] is Map<String, dynamic>
          ? TaskBotPendingApproval.fromJson(
              json['pendingApproval'] as Map<String, dynamic>,
            )
          : null,
      pendingInput: json['pendingInput'] is Map<String, dynamic>
          ? InputRequestModel.fromJson(
              json['pendingInput'] as Map<String, dynamic>,
            )
          : null,
      messages: rawMessages is List
          ? rawMessages
                .whereType<Map<String, dynamic>>()
                .map(TaskBotChatMessage.fromJson)
                .toList(growable: false)
          : const [],
      deliveryMode: (mode != null && mode.isNotEmpty) ? mode : null,
      deliveryReason:
          (json['reason'] ?? json['queueReason'] ?? json['deliveryReason'])
              ?.toString()
              .trim(),
      queuedCount:
          ((json['queuedCount'] ?? json['pendingQueueCount']) as num?)
              ?.toInt() ??
          0,
    );
  }
}

class TaskBotDeliveryReceipt {
  const TaskBotDeliveryReceipt({
    required this.mode,
    required this.text,
    required this.isSteered,
    this.queuedCount = 0,
  });

  final String mode;
  final String text;
  final bool isSteered;
  final int queuedCount;
}

/// 解析发送接口返回的插话/排队回执文案，对齐产品收口提示。
TaskBotDeliveryReceipt? resolveTaskBotDeliveryReceipt(
  TaskBotChatThread thread, {
  bool fallbackWaitingApproval = false,
}) {
  final mode = thread.deliveryMode?.trim().toLowerCase() ?? '';
  if (mode.isEmpty) return null;
  final reason = thread.deliveryReason?.trim().toLowerCase() ?? '';
  if (mode == 'steered') {
    return TaskBotDeliveryReceipt(
      mode: 'steered',
      text: '已实时引导',
      isSteered: true,
      queuedCount: thread.queuedCount,
    );
  }
  final waitingApproval =
      mode == 'queued_approval' ||
      mode == 'queued_waiting_approval' ||
      reason == 'waiting_approval' ||
      (mode.startsWith('queued') &&
          (fallbackWaitingApproval || thread.status == 'waiting_approval'));
  if (waitingApproval) {
    return TaskBotDeliveryReceipt(
      mode: 'queued_waiting_approval',
      text: '已排队，处理当前审批后继续',
      isSteered: false,
      queuedCount: thread.queuedCount,
    );
  }
  if (mode == 'queued' || mode == 'queued_busy' || mode.startsWith('queued')) {
    return TaskBotDeliveryReceipt(
      mode: 'queued',
      text: '已排队，当前任务完成后继续',
      isSteered: false,
      queuedCount: thread.queuedCount,
    );
  }
  return null;
}

/// 判断异常是否属于队列上限冲突，便于在 UI 层保留草稿而不丢失用户输入。
bool isTaskBotQueueFullError(Object error, {int? statusCode, String? code}) {
  final c = (code ?? '').toLowerCase();
  final msg = error.toString().toLowerCase();
  if (c.contains('queue_full') ||
      c.contains('queue is full') ||
      c.contains('队列已满') ||
      c.contains('排队已满') ||
      msg.contains('queue_full') ||
      msg.contains('queue is full') ||
      msg.contains('队列已满') ||
      msg.contains('排队已满')) {
    return true;
  }
  final hasQueueKeyword =
      c.contains('queue') ||
      c.contains('队列') ||
      c.contains('排队') ||
      msg.contains('队列') ||
      msg.contains('排队') ||
      msg.contains('queue');
  if ((statusCode == 409 || statusCode == 429) && hasQueueKeyword) {
    return true;
  }
  return (msg.contains('409') || msg.contains('429')) && hasQueueKeyword;
}

class TaskBotInterruptResult {
  const TaskBotInterruptResult({
    this.stoppedChat = false,
    this.stoppedTasks = 0,
    this.stoppedHeartbeat = false,
    this.stoppedSchedules = 0,
    this.schedulePreserved = false,
    this.message,
  });

  final bool stoppedChat;
  final int stoppedTasks;
  final bool stoppedHeartbeat;
  final int stoppedSchedules;
  final bool schedulePreserved;
  final String? message;

  bool get stoppedAutomationOrTask =>
      stoppedHeartbeat ||
      stoppedSchedules > 0 ||
      stoppedTasks > 0 ||
      schedulePreserved;

  factory TaskBotInterruptResult.fromJson(Map<String, dynamic> json) {
    return TaskBotInterruptResult(
      stoppedChat: json['stoppedChat'] == true,
      stoppedTasks: (json['stoppedTasks'] as num?)?.toInt() ?? 0,
      stoppedHeartbeat: json['stoppedHeartbeat'] == true,
      stoppedSchedules: (json['stoppedSchedules'] as num?)?.toInt() ?? 0,
      schedulePreserved: json['schedulePreserved'] == true,
      message: json['message']?.toString(),
    );
  }
}

class TaskBotActiveTask {
  const TaskBotActiveTask({
    required this.id,
    required this.title,
    required this.status,
    this.stage = 'analyze',
    this.gitBranch,
    this.pendingApproval,
    this.pendingInput,
    this.updatedAt,
  });

  final String id;
  final String title;
  final String status;
  final String stage;
  final String? gitBranch;
  final TaskBotPendingApproval? pendingApproval;
  final InputRequestModel? pendingInput;
  final String? updatedAt;

  bool get isRunning => const {
    'queued',
    'analyzing',
    'queued_execute',
    'running',
    'executing',
    'waiting_approval',
    'waiting_input',
  }.contains(status);

  factory TaskBotActiveTask.fromJson(Map<String, dynamic> json) {
    return TaskBotActiveTask(
      id: json['id']?.toString() ?? '',
      title: json['title']?.toString() ?? '',
      status: json['status']?.toString() ?? '',
      stage: json['stage']?.toString() ?? 'analyze',
      gitBranch: json['gitBranch']?.toString(),
      pendingApproval: json['pendingApproval'] is Map<String, dynamic>
          ? TaskBotPendingApproval.fromJson(
              json['pendingApproval'] as Map<String, dynamic>,
            )
          : null,
      pendingInput: json['pendingInput'] is Map<String, dynamic>
          ? InputRequestModel.fromJson(
              json['pendingInput'] as Map<String, dynamic>,
            )
          : null,
      updatedAt: json['updatedAt']?.toString(),
    );
  }
}

class TaskBotLiveStep {
  const TaskBotLiveStep({
    required this.id,
    required this.kind,
    required this.title,
    required this.status,
  });

  final String id;
  final String kind;
  final String title;
  final String status;

  factory TaskBotLiveStep.fromJson(Map<String, dynamic> json) {
    return TaskBotLiveStep(
      id: json['id']?.toString() ?? '',
      kind: json['kind']?.toString() ?? 'tool',
      title: json['title']?.toString() ?? '',
      status: json['status']?.toString() ?? 'running',
    );
  }
}

class TaskBotLiveActivity {
  const TaskBotLiveActivity({
    this.processTurnId,
    required this.kind,
    this.taskId,
    this.taskTitle,
    required this.status,
    required this.label,
    this.steps = const [],
    this.reasoning,
    this.preview,
    this.plan,
  });

  final String? processTurnId;
  final String kind;
  final String? taskId;
  final String? taskTitle;
  final String status;
  final String label;
  final List<TaskBotLiveStep> steps;
  final String? reasoning;
  final String? preview;
  final SessionPlanSnapshotModel? plan;

  factory TaskBotLiveActivity.fromJson(Map<String, dynamic> json) {
    final rawSteps = json['steps'];
    final turnId = json['processTurnId']?.toString().trim();
    return TaskBotLiveActivity(
      processTurnId: turnId?.isNotEmpty == true ? turnId : null,
      kind: json['kind']?.toString() ?? 'chat',
      taskId: json['taskId']?.toString(),
      taskTitle: json['taskTitle']?.toString(),
      status: json['status']?.toString() ?? 'running',
      label: json['label']?.toString() ?? '处理中…',
      steps: rawSteps is List
          ? rawSteps
                .whereType<Map<String, dynamic>>()
                .map(TaskBotLiveStep.fromJson)
                .toList(growable: false)
          : const [],
      reasoning: json['reasoning']?.toString(),
      preview: json['preview']?.toString(),
      plan: SessionPlanSnapshotModel.tryParse(json['plan']),
    );
  }
}

class TaskBotPrimaryChatView {
  const TaskBotPrimaryChatView({
    required this.thread,
    this.activeTasks = const [],
    this.messagePage,
    this.liveActivity,
    this.personaState,
    this.memoryState,
    this.heartbeat,
    this.heartbeatState,
    this.scheduleSummary,
  });

  final TaskBotChatThread thread;
  final List<TaskBotActiveTask> activeTasks;
  final TaskBotChatMessagePage? messagePage;
  final TaskBotLiveActivity? liveActivity;
  final TaskBotPersonaState? personaState;
  final TaskBotMemoryState? memoryState;
  final TaskBotHeartbeatConfig? heartbeat;
  final TaskBotHeartbeatState? heartbeatState;
  final TaskBotScheduleSummary? scheduleSummary;

  bool get shouldPoll =>
      thread.isBusy ||
      activeTasks.any((task) => task.isRunning) ||
      (heartbeatState?.running ?? false) ||
      (scheduleSummary?.runningCount ?? 0) > 0;

  factory TaskBotPrimaryChatView.fromJson(Map<String, dynamic> json) {
    final rawThread = json['thread'] is Map<String, dynamic>
        ? json['thread'] as Map<String, dynamic>
        : <String, dynamic>{};
    final rawTasks = json['activeTasks'];
    return TaskBotPrimaryChatView(
      thread: TaskBotChatThread.fromJson(rawThread),
      activeTasks: rawTasks is List
          ? rawTasks
                .whereType<Map<String, dynamic>>()
                .map(TaskBotActiveTask.fromJson)
                .toList(growable: false)
          : const [],
      messagePage: json['messagePage'] is Map
          ? TaskBotChatMessagePage.fromJson(
              (json['messagePage'] as Map).cast<String, dynamic>(),
            )
          : null,
      liveActivity: json['liveActivity'] is Map<String, dynamic>
          ? TaskBotLiveActivity.fromJson(
              json['liveActivity'] as Map<String, dynamic>,
            )
          : null,
      personaState: json['personaState'] is Map<String, dynamic>
          ? TaskBotPersonaState.fromJson(
              json['personaState'] as Map<String, dynamic>,
            )
          : null,
      memoryState: json['memoryState'] is Map<String, dynamic>
          ? TaskBotMemoryState.fromJson(
              json['memoryState'] as Map<String, dynamic>,
            )
          : null,
      heartbeat: json['heartbeat'] is Map
          ? TaskBotHeartbeatConfig.fromJson(
              (json['heartbeat'] as Map).cast<String, dynamic>(),
            )
          : null,
      heartbeatState: json['heartbeatState'] is Map
          ? TaskBotHeartbeatState.fromJson(
              (json['heartbeatState'] as Map).cast<String, dynamic>(),
            )
          : null,
      scheduleSummary: json['scheduleSummary'] is Map
          ? TaskBotScheduleSummary.fromJson(
              (json['scheduleSummary'] as Map).cast<String, dynamic>(),
            )
          : null,
    );
  }
}

class TaskBotCoreFiles {
  const TaskBotCoreFiles({
    this.identity = '',
    this.soul = '',
    this.memory = '',
    this.heartbeat = '',
    this.personaState,
    this.memoryState,
  });

  final String identity;
  final String soul;
  final String memory;
  final String heartbeat;
  final TaskBotPersonaState? personaState;
  final TaskBotMemoryState? memoryState;

  factory TaskBotCoreFiles.fromJson(Map<String, dynamic> json) {
    return TaskBotCoreFiles(
      identity: json['identity']?.toString() ?? '',
      soul: json['soul']?.toString() ?? '',
      memory: json['memory']?.toString() ?? '',
      heartbeat: json['heartbeat']?.toString() ?? '',
      personaState: json['personaState'] is Map<String, dynamic>
          ? TaskBotPersonaState.fromJson(
              json['personaState'] as Map<String, dynamic>,
            )
          : null,
      memoryState: json['memoryState'] is Map<String, dynamic>
          ? TaskBotMemoryState.fromJson(
              json['memoryState'] as Map<String, dynamic>,
            )
          : null,
    );
  }
}
