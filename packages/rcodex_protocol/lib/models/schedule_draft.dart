class ScheduleDraftInputModel {
  const ScheduleDraftInputModel({
    required this.name,
    required this.description,
    required this.executionMode,
    required this.prompt,
    required this.triggerType,
    required this.timezone,
    this.triggerExpression,
    this.runAt,
    this.intervalSeconds,
    this.workspacePath,
    this.targetSessionId,
    this.skillName,
    this.permissionMode,
    this.providerConfigId,
    this.providerDisplayName,
    this.model,
    this.reasoningEffort,
    this.serviceTier,
    this.notificationMode,
    this.notificationChannelNames = const {},
    this.notificationChannelIds = const [],
  });

  final String name;
  final String description;
  final String executionMode;
  final String prompt;
  final String triggerType;
  final String timezone;
  final String? triggerExpression;
  final String? runAt;
  final int? intervalSeconds;
  final String? workspacePath;
  final String? targetSessionId;
  final String? skillName;
  final String? permissionMode;
  final String? providerConfigId;
  final String? providerDisplayName;
  final String? model;
  final String? reasoningEffort;
  final String? serviceTier;
  final String? notificationMode;
  final Map<String, String> notificationChannelNames;
  final List<String> notificationChannelIds;

  factory ScheduleDraftInputModel.fromJson(Map<String, dynamic> json) {
    final trigger =
        (json['trigger'] as Map?)?.cast<String, dynamic>() ?? const {};
    return ScheduleDraftInputModel(
      name: json['name']?.toString().trim() ?? '',
      description: json['description']?.toString().trim() ?? '',
      executionMode: json['executionMode']?.toString().trim() ?? 'assistant',
      prompt: json['prompt']?.toString().trim() ?? '',
      triggerType: trigger['type']?.toString().trim() ?? '',
      timezone: trigger['timezone']?.toString().trim() ?? 'Asia/Shanghai',
      triggerExpression: _optionalText(trigger['expression']),
      runAt: _optionalText(trigger['runAt']),
      intervalSeconds: _optionalInt(trigger['intervalSeconds']),
      workspacePath: _optionalText(json['workspacePath']),
      targetSessionId: _optionalText(json['targetSessionId']),
      skillName: _optionalText(json['skillName']),
      permissionMode: _optionalText(json['permissionMode']),
      providerConfigId: _optionalText(json['providerConfigId']),
      providerDisplayName: _optionalText(json['providerDisplayName']),
      model: _optionalText(json['model']),
      reasoningEffort: _optionalText(json['reasoningEffort']),
      serviceTier: _optionalText(json['serviceTier']),
      notificationMode: _optionalText(json['notificationMode']),
      notificationChannelNames: {
        for (final channel
            in ((json['notificationChannels'] as List?) ?? const [])
                .whereType<Map>()
                .take(5))
          if (_optionalText(channel['id']) != null &&
              _optionalText(channel['name']) != null)
            channel['id'].toString(): channel['name'].toString(),
      },
      notificationChannelIds:
          ((json['notificationChannelIds'] as List?) ?? const [])
              .map((item) => item.toString().trim())
              .where((item) => item.isNotEmpty)
              .take(5)
              .toList(growable: false),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'name': name,
      'description': description,
      'executionMode': executionMode,
      'prompt': prompt,
      'trigger': {
        'type': triggerType,
        'timezone': timezone,
        if (triggerExpression != null) 'expression': triggerExpression,
        if (runAt != null) 'runAt': runAt,
        if (intervalSeconds != null) 'intervalSeconds': intervalSeconds,
      },
      if (workspacePath != null) 'workspacePath': workspacePath,
      if (targetSessionId != null) 'targetSessionId': targetSessionId,
      if (skillName != null) 'skillName': skillName,
      if (permissionMode != null) 'permissionMode': permissionMode,
      if (providerConfigId != null) 'providerConfigId': providerConfigId,
      if (providerDisplayName != null)
        'providerDisplayName': providerDisplayName,
      if (model != null) 'model': model,
      if (reasoningEffort != null) 'reasoningEffort': reasoningEffort,
      if (serviceTier != null) 'serviceTier': serviceTier,
      if (notificationMode != null) 'notificationMode': notificationMode,
      'notificationChannels': [
        for (final entry in notificationChannelNames.entries)
          {'id': entry.key, 'name': entry.value},
      ],
      'notificationChannelIds': notificationChannelIds,
    };
  }
}

class ScheduleDraftModel {
  const ScheduleDraftModel({
    required this.id,
    required this.operation,
    required this.sourceSessionId,
    required this.status,
    required this.createdAt,
    required this.expiresAt,
    this.confirmationToken,
    this.scheduleId,
    this.runId,
    this.expectedVersion,
    this.configurationRevision = 0,
    this.confirmedAt,
    this.cancelledAt,
    this.input,
  });

  final String id;
  final String operation;
  final String sourceSessionId;
  final String status;
  final String createdAt;
  final String expiresAt;
  final String? confirmationToken;
  final String? scheduleId;
  final String? runId;
  final int? expectedVersion;
  final int configurationRevision;
  final String? confirmedAt;
  final String? cancelledAt;
  final ScheduleDraftInputModel? input;

  bool get isPending => status == 'pending';
  bool get canResolve => isPending && (confirmationToken?.isNotEmpty ?? false);

  factory ScheduleDraftModel.fromJson(Map<String, dynamic> json) {
    final inputJson = (json['input'] as Map?)?.cast<String, dynamic>();
    return ScheduleDraftModel(
      id: json['id']?.toString().trim() ?? '',
      operation: json['operation']?.toString().trim() ?? '',
      sourceSessionId: json['sourceSessionId']?.toString().trim() ?? '',
      status: json['status']?.toString().trim() ?? 'pending',
      createdAt: json['createdAt']?.toString().trim() ?? '',
      expiresAt: json['expiresAt']?.toString().trim() ?? '',
      confirmationToken: _optionalText(json['confirmationToken']),
      scheduleId: _optionalText(json['scheduleId']),
      runId: _optionalText(json['runId']),
      expectedVersion: _optionalInt(json['expectedVersion']),
      configurationRevision: _optionalInt(json['configurationRevision']) ?? 0,
      confirmedAt: _optionalText(json['confirmedAt']),
      cancelledAt: _optionalText(json['cancelledAt']),
      input: inputJson == null
          ? null
          : ScheduleDraftInputModel.fromJson(inputJson),
    );
  }

  ScheduleDraftModel applyUpdate(Map<String, dynamic> json) {
    final updated = (json['draft'] as Map?)?.cast<String, dynamic>();
    if (updated != null) {
      final next = ScheduleDraftModel.fromJson(updated);
      // 迟到的旧配置事件不能覆盖新确认令牌或已确认状态。
      if (next.id == id &&
          next.sourceSessionId == sourceSessionId &&
          isPending &&
          next.configurationRevision >= configurationRevision) {
        return next;
      }
      return this;
    }
    final nextStatus = json['status']?.toString().trim() ?? status;
    return copyWith(
      status: nextStatus,
      scheduleId: _optionalText(json['scheduleId']) ?? scheduleId,
      runId: _optionalText(json['runId']) ?? runId,
      clearConfirmationToken: nextStatus != 'pending',
    );
  }

  ScheduleDraftModel copyWith({
    String? status,
    String? confirmationToken,
    String? scheduleId,
    String? runId,
    String? confirmedAt,
    String? cancelledAt,
    bool clearConfirmationToken = false,
  }) {
    return ScheduleDraftModel(
      id: id,
      operation: operation,
      sourceSessionId: sourceSessionId,
      status: status ?? this.status,
      createdAt: createdAt,
      expiresAt: expiresAt,
      confirmationToken: clearConfirmationToken
          ? null
          : confirmationToken ?? this.confirmationToken,
      scheduleId: scheduleId ?? this.scheduleId,
      runId: runId ?? this.runId,
      expectedVersion: expectedVersion,
      configurationRevision: configurationRevision,
      confirmedAt: confirmedAt ?? this.confirmedAt,
      cancelledAt: cancelledAt ?? this.cancelledAt,
      input: input,
    );
  }
}

String? _optionalText(Object? value) {
  final normalized = value?.toString().trim() ?? '';
  return normalized.isEmpty ? null : normalized;
}

int? _optionalInt(Object? value) {
  if (value is int) return value;
  if (value is num && value.isFinite) return value.round();
  return int.tryParse(value?.toString().trim() ?? '');
}
