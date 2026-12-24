part of 'botgroup.dart';

class BotGroupDispatchedFromMeta {
  BotGroupDispatchedFromMeta.fromJson(Map json)
    : sourceBotId = json['sourceBotId']?.toString() ?? '',
      sourceBotName = json['sourceBotName']?.toString() ?? '',
      sourceThreadId = json['sourceThreadId']?.toString() ?? '',
      sourceMessageId = json['sourceMessageId']?.toString() ?? '',
      dispatchId = json['dispatchId']?.toString() ?? '',
      autoCallback = json['autoCallback'] == true,
      wakeSourceBot = json['wakeSourceBot'] == true;
  final String sourceBotId;
  final String sourceBotName;
  final String sourceThreadId;
  final String sourceMessageId;
  final String dispatchId;
  final bool autoCallback;
  final bool wakeSourceBot;
}

class BotGroupTaskCallbackState {
  BotGroupTaskCallbackState.fromJson(Map json)
    : status = json['status']?.toString() ?? '',
      mode = json['mode']?.toString() ?? '',
      lastFinalSeq = int.tryParse(json['lastFinalSeq']?.toString() ?? '') ?? 0,
      deliveredAt = json['deliveredAt']?.toString() ?? '',
      sourceMessageId = json['sourceMessageId']?.toString() ?? '',
      error = json['error']?.toString() ?? '',
      deliveredKeys = BotGroupMessageModel._parseStringList(json['deliveredKeys']).take(20).toList();
  final String status;
  final String mode;
  final int lastFinalSeq;
  final String deliveredAt;
  final String sourceMessageId;
  final String error;
  final List<String> deliveredKeys;
}

class BotGroupCallbackReceipt {
  BotGroupCallbackReceipt.fromJson(Map json)
    : dispatchId = json['dispatchId']?.toString() ?? '',
      sourceBotId = json['sourceBotId']?.toString() ?? '',
      sourceBotName = json['sourceBotName']?.toString() ?? '',
      sourceThreadId = json['sourceThreadId']?.toString() ?? '',
      resolvedThreadId = json['resolvedThreadId']?.toString() ?? '',
      threadFallbackToPrimary = json['threadFallbackToPrimary'] == true,
      status = json['status']?.toString() ?? '',
      mode = json['mode']?.toString() ?? '',
      finalMessageSeq =
          int.tryParse(json['finalMessageSeq']?.toString() ?? '') ?? 0,
      callbackMessageId = json['callbackMessageId']?.toString() ?? '',
      wokeSourceBot = json['wokeSourceBot'] == true,
      deliveredMode = json['deliveredMode']?.toString() ?? '',
      deliveredAt = json['deliveredAt']?.toString() ?? '';
  final String dispatchId;
  final String sourceBotId;
  final String sourceBotName;
  final String sourceThreadId;
  final String resolvedThreadId;
  final bool threadFallbackToPrimary;
  final String status;
  final String mode;
  final int finalMessageSeq;
  final String callbackMessageId;
  final bool wokeSourceBot;
  final String deliveredMode;
  final String deliveredAt;
}

class BotGroupCallbackTaskSummary {
  BotGroupCallbackTaskSummary.fromJson(Map json)
    : id = json['id']?.toString() ?? '',
      groupId = json['groupId']?.toString() ?? '',
      rootSeq = int.tryParse(json['rootSeq']?.toString() ?? '') ?? 0,
      latestSeq = int.tryParse(json['latestSeq']?.toString() ?? '') ?? 0,
      title = json['title']?.toString() ?? '',
      dispatchedFrom = json['dispatchedFrom'] is Map
          ? BotGroupDispatchedFromMeta.fromJson(json['dispatchedFrom'])
          : null,
      callbackState = json['callbackState'] is Map
          ? BotGroupTaskCallbackState.fromJson(json['callbackState'])
          : null,
      stepSeqs = [
        for (final step
            in (json['steps'] is List ? json['steps'] as List : [])
                .whereType<Map>())
          if (step['seq'] is int) step['seq'] as int,
      ];
  final String id;
  final String groupId;
  final int rootSeq;
  final int latestSeq;
  final String title;
  final BotGroupDispatchedFromMeta? dispatchedFrom;
  final BotGroupTaskCallbackState? callbackState;
  final List<int> stepSeqs;
}

// 一次构建根消息和步骤索引，消息滚动时不再发请求。
Map<int, BotGroupCallbackTaskSummary> indexCallbackTasks(
  String groupId,
  dynamic raw,
) {
  final result = <int, BotGroupCallbackTaskSummary>{};
  if (raw is List) {
    for (final row in raw.whereType<Map>()) {
      if (row['groupId'] != groupId || row['dispatchedFrom'] is! Map) continue;
      final task = BotGroupCallbackTaskSummary.fromJson(row);
      if (task.dispatchedFrom!.sourceBotId.isEmpty) continue;
      for (final seq in [task.rootSeq, ...task.stepSeqs]) {
        if (seq > 0) result[seq] = task;
      }
    }
  }
  return result;
}
