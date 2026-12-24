import '../../l10n/app_text.dart';
import '../../l10n/domains/session_text.dart';
import '../../models/assistant_content_block.dart';
import '../../models/chat_message.dart';
import '../../models/gateway_event.dart';
import '../../models/generated_chat_image.dart';
import '../session_generated_image_projection.dart';
import '../session_context_compaction.dart';
import '../session_file_change_summary.dart';
import 'session_event_text_helpers.dart';
import 'session_message_list_ops.dart';

void handleOutputCompleted(
  GatewayEvent event,
  Map<String, ChatMessageModel> messageMap,
  List<ChatMessageModel> orderedMessages,
  String? eventType,
  Map<String, dynamic> jsonPayload,
  String chunk,
  Map<String, dynamic> payload,
) {
  if (eventType == 'item/completed') {
    final item =
        (jsonPayload['item'] as Map?)?.cast<String, dynamic>() ?? const {};
    final itemType = item['type']?.toString();
    final itemId = item['id']?.toString();

    if (itemType == 'agentMessage' && itemId != null && itemId.isNotEmpty) {
      final rawRequest = item['inputRequest'];
      if (rawRequest is Map) {
        upsertInputRequest(
          rawRequest.cast<String, dynamic>(),
          event,
          messageMap,
          orderedMessages,
        );
        return;
      }
      if (messageMap[itemId]?.isInputRequest == true) return;
      final turnId = jsonPayload['turnId']?.toString();
      final legacyDeltaId = turnId == null || turnId.isEmpty
          ? null
          : 'claude-delta-$turnId';
      final finalText = item['text']?.toString() ?? '';
      final contentBlocks = AssistantContentBlockModel.parseList(
        item['contentBlocks'],
      );
      final existing =
          messageMap[itemId] ??
          (legacyDeltaId == null ? null : messageMap[legacyDeltaId]);
      if (existing != null && existing.id != itemId) {
        removeMessage(
          messageMap: messageMap,
          orderedMessages: orderedMessages,
          messageId: existing.id,
        );
      }
      final generatedImages =
          existing?.generatedImages ?? const <GeneratedChatImageModel>[];
      final completedText = finalText.isNotEmpty
          ? completedAssistantText(
              existing?.text ?? '',
              finalText,
              item['textTruncated'] == true,
            )
          : existing?.text ?? '';
      final effectiveText = stripGeneratedImageMarkdown(
        completedText,
        generatedImages,
      );
      final updated =
          (existing ??
                  ChatMessageModel(
                    id: itemId,
                    type: 'assistant',
                    text: '',
                    timestamp: event.timestamp,
                    isComplete: false,
                    eventType: eventType,
                    turnId: turnId,
                  ))
              .copyWith(
                id: itemId,
                text: effectiveText,
                isComplete: true,
                turnId: turnId,
                assistantPhase: item['phase']?.toString(),
                contentRef: item['textContent'] is Map
                    ? (item['textContent'] as Map)['contentRef'] as String?
                    : null,
                isTextTruncated: item['textTruncated'] == true,
                generatedImages: generatedImages,
                contentBlocks: contentBlocks,
              );
      replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: updated,
      );
      return;
    }

    if (itemType == 'commandExecution') {
      final command = item['command']?.toString() ?? AppText.current('未知命令');
      final output = item['aggregatedOutput']?.toString() ?? '';
      final exitCode = item['exitCode']?.toString() ?? AppText.current('未知');
      final messageId = itemId ?? 'command-${event.timestamp}';
      replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: messageId,
          type: 'command',
          tag: classifyCommandTag(command),
          toolType: 'shell',
          eventStatus: item['status']?.toString() ?? 'completed',
          eventLevel: item['level'] is String ? item['level'] as String : null,
          command: item['command'] is String ? item['command'] as String : null,
          exitCode: item['exitCode'] is int ? item['exitCode'] as int : null,
          turnId: jsonPayload['turnId']?.toString(),
          text: summarizeCommand(command),
          timestamp: event.timestamp,
          isComplete: true,
          eventType: eventType,
          details: [
            ChatMessageDetail(title: AppText.current('命令'), body: command),
            ChatMessageDetail(
              title: AppText.current('输出'),
              body: output.isEmpty ? AppText.current('无输出') : output,
            ),
            ChatMessageDetail(title: AppText.current('退出码'), body: exitCode),
            ...buildEventDetails(
              event,
              jsonPayload: jsonPayload,
              leading: [
                if ((item['phase']?.toString() ?? '').isNotEmpty)
                  ChatMessageDetail(
                    title: AppText.current('阶段'),
                    body: item['phase']!.toString(),
                  ),
              ],
            ),
          ],
        ),
      );
      return;
    }

    if (itemType == 'fileChange') {
      final changes = ((item['changes'] as List?) ?? const [])
          .map((entry) => (entry as Map).cast<String, dynamic>())
          .toList();
      final summary = changes.isEmpty
          ? AppText.current('文件变更')
          : SessionText.fileChangeItems(changes.length);
      final detailBody = changes
          .map((change) {
            final path = change['path']?.toString() ?? AppText.current('未知路径');
            final diff = change['diff']?.toString() ?? '';
            return '$path\n$diff';
          })
          .join('\n\n');
      final messageId = itemId ?? 'file-change-${event.timestamp}';
      replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: messageId,
          type: 'command',
          tag: AppText.current('代码变更'),
          toolType: 'file-change',
          eventStatus: item['status']?.toString() ?? 'completed',
          eventLevel: item['level'] is String ? item['level'] as String : null,
          turnId: jsonPayload['turnId']?.toString(),
          text: summarizeFileChanges(changes),
          timestamp: event.timestamp,
          isComplete: true,
          eventType: eventType,
          details: [
            ChatMessageDetail(title: AppText.current('摘要'), body: summary),
            ChatMessageDetail(
              title: AppText.current('变更详情'),
              body: detailBody.isEmpty ? AppText.current('无明细') : detailBody,
              isExpandedByDefault: true,
            ),
            ...buildEventDetails(event, jsonPayload: jsonPayload),
          ],
        ),
      );
      return;
    }

    if (itemType == 'reasoning') {
      final body = extractReasoningItemText(item);
      if (body.isEmpty) {
        return;
      }
      final id = 'reasoning-${itemId ?? event.timestamp}';
      final existing = messageMap[id];
      final status = item['status']?.toString() ?? 'completed';
      final ref = item['textContent'] is Map
          ? (item['textContent'] as Map)['contentRef'] as String?
          : null;
      replaceMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: id,
          type: 'system',
          tag: AppText.current('思考'),
          text: AppText.current(
            status == 'cancelled'
                ? '思考已中断'
                : status == 'failed'
                ? '思考未完成'
                : '思考完成',
          ),
          timestamp: existing?.timestamp ?? event.timestamp,
          details: [
            ChatMessageDetail(
              title: AppText.current('思考过程'),
              body: body,
              contentRef: ref,
            ),
            if (item['textTruncated'] == true)
              ChatMessageDetail(
                title: AppText.current('提示'),
                body: AppText.current(
                  ref == null ? '思考预览已截断，完整内容未保留' : '思考较长，已显示预览',
                ),
              ),
          ],
          isComplete: true,
          eventType: 'reasoning',
          eventStatus: status,
          eventLevel: item['level'] is String ? item['level'] as String : null,
          turnId: jsonPayload['turnId']?.toString(),
        ),
      );
      return;
    }
  }

  if (eventType == 'turn/diff/updated') {
    final diff = jsonPayload['diff']?.toString() ?? chunk;
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: ChatMessageModel(
        id: 'diff-${event.timestamp}',
        type: 'command',
        tag: AppText.current('代码变更'),
        toolType: 'file-change',
        eventStatus: jsonPayload['status']?.toString(),
        text: truncateInline(
          summarizeChangedFilePaths(unifiedDiffFilePaths(diff)),
          maxLength: 64,
        ),
        timestamp: event.timestamp,
        isComplete: true,
        eventType: eventType,
        turnId: jsonPayload['turnId']?.toString(),
        details: [
          ChatMessageDetail(
            title: AppText.current('Diff 详情'),
            body: diff.isEmpty ? AppText.current('无 diff 内容') : diff,
            isExpandedByDefault: true,
          ),
          ...buildEventDetails(event, jsonPayload: jsonPayload),
        ],
      ),
    );
    return;
  }

  if (eventType == 'foreground/approval-alert') {
    final summary = jsonPayload['summary']?.toString().trim() ?? '';
    final reason = jsonPayload['reason']?.toString().trim() ?? '';
    final lines = <String>[AppText.current('检测到新的待授权操作，请先完成确认后再继续执行。')];
    if (summary.isNotEmpty) {
      lines.add('${AppText.current('待确认内容：')}$summary');
    }
    if (reason.isNotEmpty) {
      lines.add('${AppText.current('触发原因：')}$reason');
    }

    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: ChatMessageModel(
        id: 'foreground-approval-${event.sessionId}-${event.timestamp}',
        type: 'system',
        text: lines.join('\n'),
        timestamp: event.timestamp,
        isComplete: true,
        eventType: eventType,
      ),
    );
    return;
  }

  if ((eventType ?? '').startsWith('warning') ||
      (eventType ?? '').startsWith('error')) {
    final summaryText = summarizeWarningOrErrorEvent(
      eventType: eventType ?? '',
      chunk: chunk,
      jsonPayload: jsonPayload,
      payload: payload.cast<String, dynamic>(),
    );
    if ((eventType ?? '').startsWith('warning') &&
        isContextCompactionAdvisory(summaryText)) {
      // 原生完成后紧随的提醒已在完成卡片详情中展示；独立提醒不当作完成证据。
      if (orderedMessages.isNotEmpty &&
          orderedMessages.last.eventType == 'context/compaction/completed') {
        return;
      }
      upsertMessage(
        messageMap: messageMap,
        orderedMessages: orderedMessages,
        message: ChatMessageModel(
          id: 'system-${event.timestamp}',
          type: 'system',
          text: AppText.current('对话较长，回答准确性可能下降'),
          timestamp: event.timestamp,
          isComplete: true,
          eventType: 'context/compaction-advisory',
          eventLevel: 'warning',
          details: [
            ChatMessageDetail(
              title: AppText.current('说明'),
              body: AppText.current(contextCompactionNote),
            ),
          ],
        ),
      );
      return;
    }
    upsertMessage(
      messageMap: messageMap,
      orderedMessages: orderedMessages,
      message: ChatMessageModel(
        id: 'system-${event.timestamp}',
        type: 'system',
        text: summaryText,
        eventLevel: (eventType ?? '').startsWith('error') ? 'error' : 'warning',
        eventStatus: jsonPayload['status']?.toString(),
        timestamp: event.timestamp,
        isComplete: true,
        eventType: eventType,
        details: buildEventDetails(event, jsonPayload: jsonPayload),
      ),
    );
    return;
  }
}
