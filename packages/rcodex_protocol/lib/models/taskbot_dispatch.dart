part of 'taskbot.dart';

class TaskBotGroupDispatchPolicy {
  const TaskBotGroupDispatchPolicy({
    this.enabled = false,
    this.allowedGroupIds = const [],
    this.autoCallback = true,
    bool wakeSourceBot = true,
  }) : wakeSourceBot = autoCallback && wakeSourceBot;
  final bool enabled, autoCallback, wakeSourceBot;
  final List<String> allowedGroupIds;
  factory TaskBotGroupDispatchPolicy.fromJson(Map json) =>
      TaskBotGroupDispatchPolicy(
        enabled: json['enabled'] == true,
        allowedGroupIds: _ids(
          json['allowedGroupIds'],
        ).toSet().take(20).toList(),
        autoCallback: json['autoCallback'] != false,
        wakeSourceBot: json['wakeSourceBot'] != false,
      );
  Map<String, dynamic> toJson() => {
    'enabled': enabled,
    'allowedGroupIds': allowedGroupIds.toSet().take(20).toList(),
    'autoCallback': autoCallback,
    'wakeSourceBot': wakeSourceBot,
  };
}

List<String> _ids(dynamic raw) => raw is List
    ? raw.whereType<String>().where((s) => s.trim().isNotEmpty).toList()
    : [];
List<T> _objects<T>(dynamic raw, T Function(Map) parse, {int limit = 1000}) =>
    raw is List ? raw.whereType<Map>().take(limit).map(parse).toList() : [];

class TaskBotGroupDispatchAttachmentSource {
  const TaskBotGroupDispatchAttachmentSource(
    this.source, {
    this.path,
    this.attachmentId,
  });
  factory TaskBotGroupDispatchAttachmentSource.fromJson(Map json) =>
      TaskBotGroupDispatchAttachmentSource(
        json['source']?.toString() ?? '',
        path: json['path']?.toString(),
        attachmentId: json['attachmentId']?.toString(),
      );
  final String source;
  final String? path, attachmentId;
  Map<String, dynamic> toJson() => {
    'source': source,
    if (path != null) 'path': path,
    if (attachmentId != null) 'attachmentId': attachmentId,
  };
}

class BotGroupDispatchTargetSummary {
  BotGroupDispatchTargetSummary.fromJson(Map json)
    : groupId = json['groupId']?.toString() ?? '',
      name = json['name']?.toString() ?? '',
      members = {
        for (final m
            in (json['members'] is List ? json['members'] as List : [])
                .whereType<Map>())
          if (m['handle'] is String &&
              m['name'] is String &&
              m['name'] != m['handle'] &&
              m['name'] != '')
            m['handle'] as String: m['name'] as String,
      };
  final String groupId, name;
  final Map<String, String> members;
}

class TaskBotGroupDispatchProposal {
  TaskBotGroupDispatchProposal.fromJson(Map json)
    : id = json['id']?.toString() ?? '',
      status = json['status']?.toString() ?? '',
      groupId = json['groupId']?.toString() ?? '',
      groupName = json['groupName']?.toString() ?? '',
      candidateGroupIds = _ids(json['candidateGroupIds']),
      mentions = _ids(json['mentions']),
      content = json['content']?.toString() ?? '',
      deliveryMode = json['deliveryMode']?.toString() ?? '',
      idempotencyKey = json['idempotencyKey']?.toString() ?? '',
      createdAt = json['createdAt']?.toString() ?? '',
      dispatchedGroupId = json['dispatchedGroupId']?.toString() ?? '',
      dispatchedGroupName = json['dispatchedGroupName']?.toString() ?? '',
      dispatchedMessageId = json['dispatchedMessageId']?.toString() ?? '',
      dispatchedMessageSeq =
          int.tryParse(json['dispatchedMessageSeq']?.toString() ?? '') ?? 0,
      dispatchedAt = json['dispatchedAt']?.toString() ?? '',
      routedBotIds = _ids(json['routedBotIds']),
      steeredBotIds = _ids(json['steeredBotIds']),
      attachmentCount =
          int.tryParse(json['attachmentCount']?.toString() ?? '') ?? 0,
      cancelledAt = json['cancelledAt']?.toString() ?? '',
      autoCallback = json['autoCallback'] != false,
      wakeSourceBot = json['wakeSourceBot'] != false,
      sourceThreadId = json['sourceThreadId']?.toString() ?? '',
      callbackStatus = json['callbackStatus']?.toString() ?? '',
      callbackAt = json['callbackAt']?.toString() ?? '',
      callbackMessageId = json['callbackMessageId']?.toString() ?? '',
      callbackFinalSeq =
          int.tryParse(json['callbackFinalSeq']?.toString() ?? '') ?? 0,
      callbackError = json['callbackError']?.toString() ?? '',
      autoDispatched = json['autoDispatched'] == true,
      autoDispatchFallbackReason =
          json['autoDispatchFallbackReason']?.toString() ?? '',
      attachments = _objects(
        json['attachments'],
        TaskBotGroupDispatchAttachmentSource.fromJson,
      );
  final String id;
  final String status;
  final String groupId;
  final String groupName;
  final List<String> candidateGroupIds;
  final List<String> mentions;
  final String content;
  final String deliveryMode;
  final String idempotencyKey;
  final String createdAt;
  final String dispatchedGroupId;
  final String dispatchedGroupName;
  final String dispatchedMessageId;
  final int dispatchedMessageSeq;
  final String dispatchedAt;
  final List<String> routedBotIds;
  final List<String> steeredBotIds;
  final int attachmentCount;
  final String cancelledAt;
  final bool autoCallback;
  final bool wakeSourceBot;
  final String sourceThreadId;
  final String callbackStatus;
  final String callbackAt;
  final String callbackMessageId;
  final int callbackFinalSeq;
  final String callbackError;
  final bool autoDispatched;
  final String autoDispatchFallbackReason;
  final List<TaskBotGroupDispatchAttachmentSource> attachments;
}

class TaskBotGroupCallbackArtifactRef {
  TaskBotGroupCallbackArtifactRef.fromJson(Map json)
    : label = json['label']?.toString() ?? '',
      path = json['path']?.toString() ?? '',
      url = json['url']?.toString() ?? '',
      kind = json['kind']?.toString() ?? '';
  final String label;
  final String path;
  final String url;
  final String kind;
}

class TaskBotGroupCallbackMeta {
  TaskBotGroupCallbackMeta.fromJson(Map json)
    : dispatchId = json['dispatchId']?.toString() ?? '',
      groupId = json['groupId']?.toString() ?? '',
      groupName = json['groupName']?.toString() ?? '',
      rootMessageSeq =
          int.tryParse(json['rootMessageSeq']?.toString() ?? '') ?? 0,
      finalMessageSeq =
          int.tryParse(json['finalMessageSeq']?.toString() ?? '') ?? 0,
      status = json['status']?.toString() ?? '',
      mode = json['mode']?.toString() ?? '',
      finalSenderName = json['finalSenderName']?.toString() ?? '',
      taskTitle = json['taskTitle']?.toString() ?? '',
      truncated = json['truncated'] == true,
      wokeSourceBot = json['wokeSourceBot'] == true,
      deliveredMode = json['deliveredMode']?.toString() ?? '',
      threadFallbackToPrimary = json['threadFallbackToPrimary'] == true,
      callbackDepth =
          int.tryParse(json['callbackDepth']?.toString() ?? '') ?? 0,
      artifacts = _objects(
        json['artifacts'],
        TaskBotGroupCallbackArtifactRef.fromJson,
        limit: 10,
      );
  final String dispatchId;
  final String groupId;
  final String groupName;
  final int rootMessageSeq;
  final int finalMessageSeq;
  final String status;
  final String mode;
  final String finalSenderName;
  final String taskTitle;
  final bool truncated;
  final bool wokeSourceBot;
  final String deliveredMode;
  final bool threadFallbackToPrimary;
  final int callbackDepth;
  final List<TaskBotGroupCallbackArtifactRef> artifacts;
}

class TaskBotDispatchReceipt {
  TaskBotDispatchReceipt.fromJson(Map json)
    : dispatchId = json['dispatchId']?.toString() ?? '',
      groupId = json['groupId']?.toString() ?? '',
      groupName = json['groupName']?.toString() ?? '',
      groupMessageId = json['groupMessageId']?.toString() ?? '',
      groupMessageSeq =
          int.tryParse(json['groupMessageSeq']?.toString() ?? '') ?? 0,
      routedBotIds = _ids(json['routedBotIds']),
      steeredBotIds = _ids(json['steeredBotIds']),
      attachmentCount =
          int.tryParse(json['attachmentCount']?.toString() ?? '') ?? 0,
      createdAt = json['createdAt']?.toString() ?? '';
  final String dispatchId;
  final String groupId;
  final String groupName;
  final String groupMessageId;
  final int groupMessageSeq;
  final List<String> routedBotIds;
  final List<String> steeredBotIds;
  final int attachmentCount;
  final String createdAt;
}
