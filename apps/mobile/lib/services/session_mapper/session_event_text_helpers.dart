import 'dart:convert';

import '../../l10n/app_text.dart';
import '../../models/chat_message.dart';
import '../../models/gateway_event.dart';
import '../../models/generated_chat_image.dart';
import '../session_file_change_summary.dart';

String extractReasoningItemText(Map<String, dynamic> item) {
  final parts = <String>[];
  void collect(Object? value) {
    if (value is String) {
      final trimmed = value.trim();
      if (trimmed.isNotEmpty) {
        parts.add(trimmed);
      }
      return;
    }
    if (value is List) {
      for (final entry in value.take(32)) {
        if (entry is String) {
          final trimmed = entry.trim();
          if (trimmed.isNotEmpty) {
            parts.add(trimmed);
          }
        } else if (entry is Map && entry['text'] is String) {
          final trimmed = (entry['text'] as String).trim();
          if (trimmed.isNotEmpty) {
            parts.add(trimmed);
          }
        }
      }
    }
  }

  collect(item['text']);
  if (parts.isEmpty) {
    collect(item['summary']);
  }
  if (parts.isEmpty) {
    collect(item['content']);
  }
  return parts.join('\n\n');
}

String normalizeCommandText(String command) {
  final trimmed = command.trim();
  if (trimmed.startsWith('/bin/bash -lc ')) {
    final body = trimmed.substring('/bin/bash -lc '.length).trim();
    if ((body.startsWith("'") && body.endsWith("'")) ||
        (body.startsWith('"') && body.endsWith('"'))) {
      return body.substring(1, body.length - 1);
    }
    return body;
  }

  return trimmed;
}

String truncateInline(String value, {int maxLength = 56}) {
  final normalized = value.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return '${normalized.substring(0, maxLength - 3)}...';
}

String classifyCommandTag(String command) {
  final normalized = normalizeCommandText(command).toLowerCase();
  if (normalized.startsWith('git ')) {
    return 'Git';
  }
  if (normalized.startsWith('curl ')) {
    return 'Curl';
  }
  return AppText.current('命令');
}

String summarizeCommand(String command) {
  return truncateInline(normalizeCommandText(command));
}

String summarizeFileChanges(List<Map<String, dynamic>> changes) {
  return truncateInline(
    summarizeChangedFilePaths(
      changes.map((change) => change['path']),
      fallback: AppText.current('暂无变更明细'),
    ),
    maxLength: 64,
  );
}

String prettyJson(Object? value) {
  if (value == null) {
    return 'null';
  }

  const encoder = JsonEncoder.withIndent('  ');
  try {
    return encoder.convert(value);
  } catch (_) {
    return value.toString();
  }
}

String readStructuredEventText(Object? value) {
  if (value == null) {
    return '';
  }

  if (value is String) {
    return value.trim();
  }

  if (value is Map) {
    final map = value.cast<dynamic, dynamic>();
    for (final key in const [
      'message',
      'error',
      'text',
      'detail',
      'details',
      'reason',
      'summary',
      'description',
      'status',
    ]) {
      final text = readStructuredEventText(map[key]);
      if (text.isNotEmpty) {
        return text;
      }
    }

    final itemText = readStructuredEventText(map['item']);
    if (itemText.isNotEmpty) {
      return itemText;
    }
  }

  if (value is Iterable) {
    for (final item in value) {
      final text = readStructuredEventText(item);
      if (text.isNotEmpty) {
        return text;
      }
    }
  }

  return '';
}

List<GeneratedChatImageModel> mergeGeneratedImages(
  List<GeneratedChatImageModel> current,
  List<GeneratedChatImageModel> incoming,
) {
  final byIdentity = <String, GeneratedChatImageModel>{};
  for (final image in [...current, ...incoming]) {
    if (image.identityKey.isNotEmpty) {
      byIdentity[image.identityKey] = image;
    }
  }
  return List.unmodifiable(byIdentity.values);
}

const _legacyTruncatedAgentMessageLength = 4001;

String completedAssistantText(
  String existingText,
  String completedText, [
  bool truncated = false,
]) {
  if (truncated &&
      existingText.length > completedText.length &&
      existingText.startsWith(completedText)) {
    return existingText;
  }
  final legacyPrefix = completedText.endsWith('…')
      ? completedText.substring(0, completedText.length - 1)
      : '';
  // 仅兼容旧 Gateway 固定的 4000 字符截断，正常终态仍应覆盖流式草稿。
  if (existingText.length > completedText.length &&
      completedText.length == _legacyTruncatedAgentMessageLength &&
      legacyPrefix.length == _legacyTruncatedAgentMessageLength - 1 &&
      existingText.startsWith(legacyPrefix)) {
    return existingText;
  }
  return completedText;
}

String summarizeWarningOrErrorEvent({
  required String eventType,
  required String chunk,
  required Map<String, dynamic> jsonPayload,
  required Map<String, dynamic> payload,
}) {
  final trimmedChunk = chunk.trim();
  if (trimmedChunk.isNotEmpty) {
    try {
      final parsed = jsonDecode(trimmedChunk);
      final parsedChunkText = readStructuredEventText(parsed);
      if (parsedChunkText.isNotEmpty) {
        return parsedChunkText;
      }
    } catch (_) {
      // chunk 可能只是普通 stderr 文本，不是 JSON；直接使用原文即可。
    }
    return trimmedChunk;
  }

  final jsonText = readStructuredEventText(jsonPayload);
  if (jsonText.isNotEmpty) {
    return jsonText;
  }

  final payloadText = readStructuredEventText(payload);
  if (payloadText.isNotEmpty) {
    return payloadText;
  }

  return eventType.isNotEmpty ? eventType : AppText.current('系统异常事件');
}

List<ChatMessageDetail> buildEventDetails(
  GatewayEvent event, {
  Map<String, dynamic>? jsonPayload,
  List<ChatMessageDetail> leading = const [],
}) {
  final payload = event.payload ?? const <String, dynamic>{};
  final effectivePayload = jsonPayload ?? payload;
  final eventType = payload['eventType']?.toString() ?? '';
  final hideRawStructure =
      eventType == 'item/agentMessage/delta' ||
      eventType == 'item/commandExecution/outputDelta';
  final details = <ChatMessageDetail>[
    ...leading,
    ChatMessageDetail(title: AppText.current('时间'), body: event.timestamp),
    if ((event.sessionId ?? '').isNotEmpty)
      ChatMessageDetail(
        title: AppText.current('会话 ID'),
        body: event.sessionId!,
      ),
    if ((payload['eventType']?.toString() ?? '').isNotEmpty &&
        !hideRawStructure)
      ChatMessageDetail(
        title: AppText.current('底层事件类型'),
        body: payload['eventType']!.toString(),
      ),
    if (!hideRawStructure)
      ChatMessageDetail(
        title: AppText.current('原始事件'),
        body: prettyJson(effectivePayload),
      ),
  ];
  return details;
}
