import '../l10n/protocol_text.dart';
import 'session_permission_mode.dart';
import 'session_provider_capabilities.dart';
import 'session_type.dart';

// 与 Gateway isInternalManagedSession 保持一致，旧标题规则只适用于已隐藏会话。
final _legacyInternalTitle = RegExp(
  r'^\[(?:群协作\]|群聊\]|动作集生成\]|小助手|智能体\]|巡检\]|主动巡检\]|#[Ww]\d+\]|[^\]]*小助手\]|[^\]]+\]\s*(?:分析|执行|任务)\s*·)',
);

bool isInternalSessionData({
  Object? internalOrigin,
  Object? scheduleId,
  Object? scheduleRunId,
  Object? approvalDelegationPolicy,
  Object? hiddenAt,
  Object? title,
}) =>
    (internalOrigin is String && internalOrigin.isNotEmpty) ||
    (scheduleId is String && scheduleId.isNotEmpty) ||
    (scheduleRunId is String && scheduleRunId.isNotEmpty) ||
    (approvalDelegationPolicy is String &&
        approvalDelegationPolicy.isNotEmpty) ||
    (hiddenAt is String &&
        hiddenAt.trim().isNotEmpty &&
        title is String &&
        _legacyInternalTitle.hasMatch(title.trim()));

class RemoteSessionModel {
  const RemoteSessionModel({
    required this.id,
    this.pendingFirstTurn = false,
    required this.provider,
    this.providerConfigId,
    this.providerDisplayName,
    this.agentPreset,
    this.agentPresetName,
    this.sessionType = SessionType.development,
    required this.title,
    this.displayName,
    this.latestPrompt,
    required this.workspacePath,
    required this.status,
    this.pendingApprovalCount,
    required this.command,
    required this.args,
    required this.prompt,
    required this.createdAt,
    required this.lastUpdatedAt,
    this.modelLabel,
    this.modelProvider,
    this.modelOverride,
    this.reasoningEffort,
    this.serviceTier,
    this.permissionMode,
    this.memoryMode,
    this.providerSessionId,
    this.pastProviderSessionIds = const [],
    this.activeTurnId,
    this.lastCompletedTurnId,
    this.handoffPending = false,
    this.canResume,
    this.resumeStatus,
    this.resumeFailureReason,
    this.forkedFromSessionId,
    this.forkedFromTurnId,
    this.forkedFromTitle,
    this.branchCutoffAt,
    this.startedAt,
    this.finishedAt,
    this.lastTurnStartedAt,
    this.lastTurnFinishedAt,
    this.internalOrigin,
    this.scheduleId,
    this.scheduleRunId,
    this.approvalDelegationPolicy,
    this.hiddenAt,
    this.pinnedAt,
    this.pid,
    this.exitCode,
  });

  final String id;
  final bool pendingFirstTurn;
  final String provider;
  final String? providerConfigId;
  final String? providerDisplayName;
  final String? agentPreset;
  final String? agentPresetName;
  final SessionType sessionType;
  final String? providerSessionId;
  final List<String> pastProviderSessionIds;
  final String title;
  final String? displayName;
  final String? latestPrompt;
  final String workspacePath;
  final String status;
  final int? pendingApprovalCount;
  final String command;
  final List<String> args;
  final String prompt;
  final String? modelLabel;
  final String? modelProvider;
  final String? modelOverride;
  final String? reasoningEffort;
  final String? serviceTier;
  final String? permissionMode;
  final String? memoryMode;
  final String createdAt;
  final String lastUpdatedAt;
  final String? activeTurnId;
  final String? lastCompletedTurnId;
  final bool handoffPending;
  final bool? canResume;
  final String? resumeStatus;
  final String? resumeFailureReason;
  final String? startedAt;
  final String? finishedAt;
  final String? lastTurnStartedAt;
  final String? lastTurnFinishedAt;
  final String? forkedFromSessionId;
  final String? forkedFromTurnId;
  final String? forkedFromTitle;
  final String? branchCutoffAt;

  final String? internalOrigin;
  final String? scheduleId;
  final String? scheduleRunId;
  final String? approvalDelegationPolicy;
  final String? hiddenAt;
  final String? pinnedAt;
  final int? pid;
  final int? exitCode;

  bool get isBranch => forkedFromTurnId?.isNotEmpty == true;
  bool get isResumable => canResume ?? false;
  bool get isAssistant => sessionType == SessionType.assistant;

  bool get hasActiveTurn => activeTurnId != null && activeTurnId!.isNotEmpty;
  bool get isInternalManaged => isInternalSessionData(
    internalOrigin: internalOrigin,
    scheduleId: scheduleId,
    scheduleRunId: scheduleRunId,
    approvalDelegationPolicy: approvalDelegationPolicy,
    hiddenAt: hiddenAt,
    title: title,
  );

  bool get isHidden => hiddenAt != null && hiddenAt!.trim().isNotEmpty;
  bool get isPinned => pinnedAt != null && pinnedAt!.trim().isNotEmpty;

  // 用户命名优先用于列表管理；未命名时继续展示最近一轮需求。
  // 原始 prompt/title 仍用于重新发起、历史背景和底层会话语义。
  String get displayTitle {
    final normalizedDisplayName = displayName?.trim();
    if (normalizedDisplayName != null && normalizedDisplayName.isNotEmpty) {
      return normalizedDisplayName;
    }

    final normalizedLatestPrompt = latestPrompt?.trim();
    if (normalizedLatestPrompt != null && normalizedLatestPrompt.isNotEmpty) {
      return normalizedLatestPrompt;
    }

    return title;
  }

  String get providerLabel {
    final displayName = providerDisplayName?.trim();
    if (displayName != null && displayName.isNotEmpty) {
      return displayName;
    }

    switch (provider) {
      case 'pi-agent':
        return 'PI Agent';
      case 'deepseek-harness':
        return 'DeepSeek Harness';
      case 'claude-code':
        return 'Claude Code';
      case 'antigravity':
        return 'Antigravity CLI';
      case 'deveco-code':
        return 'DevEco Code';
      case 'codex':
        return 'Codex';
      default:
        return ProtocolText.current('AI 助手');
    }
  }

  String get effectiveModelLabel {
    final override = modelOverride?.trim();
    if (override != null && override.isNotEmpty) {
      return override;
    }

    final label = modelLabel?.trim();
    if (label != null && label.isNotEmpty) {
      return label;
    }

    return '';
  }

  String get reasoningEffortLabel {
    return ProtocolText.reasoningEffortDisplayName(reasoningEffort);
  }

  String get serviceTierLabel {
    return serviceTier == 'fast'
        ? ProtocolText.current('快速')
        : ProtocolText.current('标准');
  }

  String get permissionModeLabel {
    return sessionPermissionModeLabel(permissionMode);
  }

  // 会话列表和详情页都需要一个“最近活跃时间”，
  // 这里统一按最近 turn、结束时间、更新时间的优先级做回退，
  // 避免页面层反复堆叠同样的判空逻辑。
  String get effectiveActivityAt {
    return lastTurnFinishedAt ??
        lastTurnStartedAt ??
        finishedAt ??
        startedAt ??
        lastUpdatedAt;
  }

  String get statusLabel {
    switch (status) {
      case 'starting':
        return ProtocolText.current('准备执行');
      case 'running':
        return ProtocolText.current('执行中');
      case 'waiting-approval':
        return ProtocolText.current('等待授权');
      case 'completed':
        return ProtocolText.current('已完成');
      case 'failed':
        return ProtocolText.current('执行失败');
      case 'cancelled':
        return ProtocolText.current('已取消');
      default:
        return ProtocolText.current('状态未知');
    }
  }

  String get resumeLabel {
    if (resumeStatus == 'missing-thread' || resumeStatus == 'resume-failed') {
      return ProtocolText.current('原会话不可恢复');
    }

    if (isResumable) {
      return ProtocolText.current('可继续');
    }

    return ProtocolText.current('仅回看');
  }

  String get resumeDescription {
    if (resumeStatus == 'missing-thread') {
      return ProtocolText.providerSessionUnavailable(providerLabel);
    }

    if (resumeStatus == 'resume-failed') {
      final reason = resumeFailureReason?.trim();
      return ProtocolText.providerSessionResumeFailed(providerLabel, reason);
    }

    if (isResumable) {
      return ProtocolText.current('这个会话还可以继续追问，接着推进之前的任务。');
    }

    return ProtocolText.current('当前只保留了历史记录，暂时不能继续执行。');
  }

  factory RemoteSessionModel.fromJson(Map<String, dynamic> json) {
    final provider = json['provider'] as String? ?? 'codex';
    final sessionType = normalizeSessionType(json['sessionType']);
    return RemoteSessionModel(
      id: json['id'] as String? ?? '',
      pendingFirstTurn: json['pendingFirstTurn'] == true,
      provider: provider,
      providerConfigId: _optionalString(json['providerConfigId']),
      providerDisplayName: _optionalString(json['providerDisplayName']),
      agentPreset: _optionalString(json['agentPreset']),
      agentPresetName: _optionalString(json['agentPresetName']),
      sessionType: sessionType,
      providerSessionId: json['providerSessionId'] as String?,
      pastProviderSessionIds:
          ((json['pastProviderSessionIds'] as List?) ?? const [])
              .map((item) => item.toString())
              .toList(),
      title: json['title'] as String? ?? '',
      displayName: json['displayName'] as String?,
      latestPrompt: json['latestPrompt'] as String?,
      workspacePath: sessionType == SessionType.assistant
          ? ''
          : json['workspacePath'] as String? ?? '',
      status: json['status'] as String? ?? '',
      pendingApprovalCount: (json['pendingApprovalCount'] as num?)?.toInt(),
      command: json['command'] as String? ?? '',
      args: ((json['args'] as List?) ?? const [])
          .map((item) => item.toString())
          .toList(),
      prompt: json['prompt'] as String? ?? '',
      modelLabel: json['modelLabel'] as String?,
      modelProvider: json['modelProvider'] as String?,
      modelOverride: json['modelOverride'] as String?,
      reasoningEffort: json['reasoningEffort'] as String?,
      serviceTier: json['serviceTier'] as String?,
      permissionMode: _parseSessionPermissionMode(
        sessionType: sessionType,
        provider: provider,
        rawPermissionMode: json['permissionMode'],
      ),
      memoryMode: json['memoryMode'] as String?,
      createdAt: json['createdAt'] as String? ?? '',
      lastUpdatedAt: json['lastUpdatedAt'] as String? ?? '',
      activeTurnId: json['activeTurnId'] as String?,
      lastCompletedTurnId: _optionalString(json['lastCompletedTurnId']),
      handoffPending: json['handoffPending'] == true,
      canResume: json['canResume'] as bool?,
      resumeStatus: json['resumeStatus'] as String?,
      resumeFailureReason: json['resumeFailureReason'] as String?,
      startedAt: json['startedAt'] as String?,
      finishedAt: json['finishedAt'] as String?,
      lastTurnStartedAt: json['lastTurnStartedAt'] as String?,
      lastTurnFinishedAt: json['lastTurnFinishedAt'] as String?,
      forkedFromSessionId: json['forkedFromSessionId'] as String?,
      forkedFromTurnId: json['forkedFromTurnId'] as String?,
      forkedFromTitle: json['forkedFromTitle'] as String?,
      branchCutoffAt: json['branchCutoffAt'] as String?,
      internalOrigin: json['internalOrigin'] as String?,
      scheduleId: json['scheduleId'] as String?,
      scheduleRunId: json['scheduleRunId'] as String?,
      approvalDelegationPolicy: json['approvalDelegationPolicy'] as String?,
      hiddenAt: json['hiddenAt'] as String?,
      pinnedAt: json['pinnedAt'] as String?,
      pid: json['pid'] as int?,
      exitCode: json['exitCode'] as int?,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'provider': provider,
      if (providerConfigId != null) 'providerConfigId': providerConfigId,
      if (providerDisplayName != null)
        'providerDisplayName': providerDisplayName,
      if (agentPreset != null) 'agentPreset': agentPreset,
      if (agentPresetName != null) 'agentPresetName': agentPresetName,
      'sessionType': sessionType.wireValue,
      if (providerSessionId != null) 'providerSessionId': providerSessionId,
      if (pastProviderSessionIds.isNotEmpty)
        'pastProviderSessionIds': pastProviderSessionIds,
      'title': title,
      if (displayName != null) 'displayName': displayName,
      if (latestPrompt != null) 'latestPrompt': latestPrompt,
      'workspacePath': isAssistant ? '' : workspacePath,
      'status': status,
      if (pendingApprovalCount != null)
        'pendingApprovalCount': pendingApprovalCount,
      'command': command,
      'args': args,
      'prompt': prompt,
      if (modelLabel != null) 'modelLabel': modelLabel,
      if (modelProvider != null) 'modelProvider': modelProvider,
      if (modelOverride != null) 'modelOverride': modelOverride,
      if (reasoningEffort != null) 'reasoningEffort': reasoningEffort,
      if (serviceTier != null) 'serviceTier': serviceTier,
      if (!isAssistant && permissionMode != null)
        'permissionMode': permissionMode,
      if (memoryMode != null) 'memoryMode': memoryMode,
      'createdAt': createdAt,
      'lastUpdatedAt': lastUpdatedAt,
      if (activeTurnId != null) 'activeTurnId': activeTurnId,
      if (lastCompletedTurnId != null)
        'lastCompletedTurnId': lastCompletedTurnId,
      if (handoffPending) 'handoffPending': true,
      if (canResume != null) 'canResume': canResume,
      if (resumeStatus != null) 'resumeStatus': resumeStatus,
      if (resumeFailureReason != null)
        'resumeFailureReason': resumeFailureReason,
      if (startedAt != null) 'startedAt': startedAt,
      if (finishedAt != null) 'finishedAt': finishedAt,
      if (lastTurnStartedAt != null) 'lastTurnStartedAt': lastTurnStartedAt,
      if (lastTurnFinishedAt != null) 'lastTurnFinishedAt': lastTurnFinishedAt,
      if (forkedFromSessionId != null)
        'forkedFromSessionId': forkedFromSessionId,
      if (forkedFromTurnId != null) 'forkedFromTurnId': forkedFromTurnId,
      if (forkedFromTitle != null) 'forkedFromTitle': forkedFromTitle,
      if (branchCutoffAt != null) 'branchCutoffAt': branchCutoffAt,
      if (internalOrigin != null) 'internalOrigin': internalOrigin,
      if (scheduleId != null) 'scheduleId': scheduleId,
      if (scheduleRunId != null) 'scheduleRunId': scheduleRunId,
      if (approvalDelegationPolicy != null)
        'approvalDelegationPolicy': approvalDelegationPolicy,
      if (hiddenAt != null) 'hiddenAt': hiddenAt,
      if (pinnedAt != null) 'pinnedAt': pinnedAt,
      if (pid != null) 'pid': pid,
      if (exitCode != null) 'exitCode': exitCode,
    };
  }
}

String? _optionalString(Object? value) {
  final normalized = value?.toString().trim() ?? '';
  return normalized.isEmpty ? null : normalized;
}

/// 只要服务端对研发会话明确返回了合法权限模式就必须保留，
/// 避免移动端兜底能力滞后于 Gateway 时把 full/auto 静默清空并覆盖回 ask。
String? _parseSessionPermissionMode({
  required SessionType sessionType,
  required String provider,
  required Object? rawPermissionMode,
}) {
  if (sessionType != SessionType.development) {
    return null;
  }
  if (rawPermissionMode is String) {
    final normalized = rawPermissionMode.trim().toLowerCase();
    if (sessionPermissionModes.contains(normalized)) {
      return normalized;
    }
  }
  return supportsSessionPermission(provider)
      ? normalizeSessionPermissionMode(
          rawPermissionMode is String ? rawPermissionMode : null,
        )
      : null;
}
