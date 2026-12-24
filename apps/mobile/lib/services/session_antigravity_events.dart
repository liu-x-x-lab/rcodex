import '../l10n/app_text.dart';
import '../models/chat_message.dart';
import '../models/gateway_event.dart';

/// 解析统一账号切号提示事件（覆盖 Codex 与 Antigravity，绝不弹窗打断）。
ChatMessageModel? accountFailoverEventMessage(
  GatewayEvent event,
  Map<String, dynamic> payload,
) {
  if (payload['eventType']?.toString() != 'account/failover') return null;
  final data = payload['jsonPayload'];
  if (data is! Map) return null;
  final explicit = data['message']?.toString().trim() ?? '';
  final fromLabel =
      (data['fromAccountLabel'] ?? data['fromAccountId'])?.toString().trim() ??
      '';
  final toLabel =
      (data['toAccountLabel'] ?? data['toAccountId'])?.toString().trim() ?? '';
  final exhausted = data['exhausted'] == true;
  final retried = data['retried'] != false;

  var text = explicit;
  if (text.isEmpty) {
    if (exhausted) {
      final provider = data['provider']?.toString() == 'antigravity'
          ? 'Antigravity'
          : 'Codex';
      final nextLabel =
          data['nextAvailableAccountLabel']?.toString().trim() ?? '';
      final nextAt = data['nextAvailableAt']?.toString().trim() ?? '';
      text = nextLabel.isNotEmpty
          ? (nextAt.isNotEmpty
                ? '当前所有 $provider 账号均已达额度上限，最快可用账号「$nextLabel」预计 $nextAt 恢复'
                : '当前所有 $provider 账号均已达额度上限，最快可用账号「$nextLabel」待恢复')
          : '当前所有 $provider 账号均已达额度上限，请稍后再试';
    } else if (fromLabel.isNotEmpty && toLabel.isNotEmpty) {
      text = retried
          ? '账号「$fromLabel」额度受限，已自动切换至「$toLabel」继续'
          : '账号「$fromLabel」额度受限，已切换默认账号为「$toLabel」';
    }
  }
  if (text.isEmpty) return null;

  return ChatMessageModel(
    id: 'account-failover-${event.timestamp}-${text.hashCode}',
    type: 'system',
    tag: AppText.current('提示'),
    eventType: 'notice',
    isComplete: true,
    text: text,
    timestamp: event.timestamp,
    turnId: data['turnId'] as String?,
  );
}

ChatMessageModel? antigravityEventMessage(
  GatewayEvent event,
  Map<String, dynamic> payload,
) {
  final data = payload['jsonPayload'];
  if (data is! Map) return null;
  final eventType = payload['eventType']?.toString();
  if (eventType == 'antigravity/notice' || eventType == 'deveco-code/notice') {
    final prefix = eventType == 'deveco-code/notice'
        ? 'deveco-code-notice'
        : 'antigravity-notice';
    final isFocus = data['noticeKind']?.toString() == 'focus';
    return ChatMessageModel(
      id: '$prefix-${event.timestamp}',
      type: 'system',
      tag: AppText.current(isFocus ? '进度' : '提示'),
      eventType: isFocus ? 'focus' : 'notice',
      isComplete: true,
      text: data['message']?.toString() ?? '',
      timestamp: event.timestamp,
      turnId: data['turnId'] as String?,
    );
  }
  final item = data['item'];
  // deveco-code 与 antigravity 共用同一套 ACP 工具事件投影结构，走同一渲染分支。
  final sourceProvider = data['sourceProvider']?.toString();
  if ((sourceProvider != 'antigravity' && sourceProvider != 'deveco-code') ||
      item is! Map ||
      item['id'] is! String ||
      ![
        'item/started',
        'item/updated',
        'item/completed',
      ].contains(payload['eventType']) ||
      !['commandExecution', 'dynamicToolCall'].contains(item['type'])) {
    return null;
  }
  final details = <ChatMessageDetail>[];
  if (item['details'] is List) {
    for (final detail in (item['details'] as List).whereType<Map>()) {
      final ref = detail['content'] is Map
          ? (detail['content'] as Map)['contentRef'] as String?
          : null;
      details.add(
        ChatMessageDetail(
          title: AppText.current(detail['title']?.toString() ?? '详情'),
          body: detail['body']?.toString() ?? '',
          isDiff: detail['format'] == 'diff',
          filePath: detail['path']?.toString() ?? '',
          contentRef: detail['format'] == 'diff' ? null : ref,
          diffContentRef: detail['format'] == 'diff' ? ref : null,
        ),
      );
      if (detail['truncated'] == true) {
        details.add(
          ChatMessageDetail(
            title: AppText.current('提示'),
            body: AppText.current(
              ref != null ? '输出预览已截断，可加载完整内容' : '输出预览已截断，完整内容未保留',
            ),
          ),
        );
      }
    }
  } else if (item['output'] is String &&
      (item['output'] as String).isNotEmpty) {
    details.add(
      ChatMessageDetail(
        title: AppText.current('输出'),
        body: item['output'] as String,
      ),
    );
  }
  if (item['exitCode'] is int) {
    details.add(
      ChatMessageDetail(
        title: AppText.current('退出码'),
        body: '${item['exitCode']}',
      ),
    );
  }
  return ChatMessageModel(
    id: item['id'] as String,
    callId: item['id'] as String,
    type: 'command',
    eventType: 'tool-call',
    eventStatus: item['status'] as String?,
    toolType:
        item['toolType'] as String? ??
        (item['type'] == 'commandExecution' ? 'shell' : 'unknown'),
    command: item['command'] as String?,
    exitCode: item['exitCode'] as int?,
    text: item['title'] as String? ?? AppText.current('工具'),
    turnId: data['turnId'] as String?,
    timestamp: event.timestamp,
    isComplete: payload['eventType'] == 'item/completed',
    details: details,
  );
}
