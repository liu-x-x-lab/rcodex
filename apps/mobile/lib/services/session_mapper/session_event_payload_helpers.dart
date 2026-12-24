import '../../l10n/app_text.dart';
import '../../models/chat_message.dart';
import '../../models/gateway_event.dart';
import '../../models/session_attachment.dart';
import '../../models/workspace_file_reference.dart';
import 'session_event_text_helpers.dart';

List<WorkspaceFileReferenceModel> parseWorkspaceFileRefs(Object? value) {
  if (value is! List) {
    return const [];
  }

  return value
      .whereType<Map>()
      .map(
        (item) =>
            WorkspaceFileReferenceModel.fromJson(item.cast<String, dynamic>()),
      )
      .where((item) => item.path.trim().isNotEmpty)
      .toList(growable: false);
}

List<SessionAttachmentModel> parseAttachments(Object? value) {
  if (value is! List) {
    return const [];
  }

  return value
      .whereType<Map>()
      .map(
        (item) => SessionAttachmentModel.fromJson(item.cast<String, dynamic>()),
      )
      .toList();
}

ChatMessageModel buildApprovalRequestedMessage(GatewayEvent event) {
  final payload = event.payload ?? const <String, dynamic>{};
  final approval =
      (payload['approval'] as Map?)?.cast<String, dynamic>() ??
      const <String, dynamic>{};
  final summary = approval['summary']?.toString().trim() ?? '';
  final reason = approval['reason']?.toString().trim() ?? '';
  final lines = <String>[AppText.current('检测到新的授权申请，请先确认后再继续执行。')];
  if (summary.isNotEmpty) {
    lines.add('${AppText.current('待确认内容：')}$summary');
  }
  if (reason.isNotEmpty) {
    lines.add('${AppText.current('触发原因：')}$reason');
  }

  return ChatMessageModel(
    id: 'approval-requested-${approval['id'] ?? event.timestamp}',
    type: 'system',
    text: lines.join('\n'),
    timestamp: event.timestamp,
    isComplete: true,
    eventType: event.type,
    details: buildEventDetails(
      event,
      jsonPayload: approval,
      leading: [
        if ((approval['command']?.toString() ?? '').isNotEmpty)
          ChatMessageDetail(
            title: AppText.current('命令'),
            body: approval['command'].toString(),
          ),
        if ((approval['cwd']?.toString() ?? '').isNotEmpty)
          ChatMessageDetail(
            title: AppText.current('工作目录'),
            body: approval['cwd'].toString(),
          ),
        if ((approval['requestMethod']?.toString() ?? '').isNotEmpty)
          ChatMessageDetail(
            title: AppText.current('授权类型'),
            body: approval['requestMethod'].toString(),
          ),
        if ((approval['sourceEventType']?.toString() ?? '').isNotEmpty)
          ChatMessageDetail(
            title: AppText.current('来源事件'),
            body: approval['sourceEventType'].toString(),
          ),
      ],
    ),
  );
}

ChatMessageModel buildApprovalResolvedMessage(GatewayEvent event) {
  final payload = event.payload ?? const <String, dynamic>{};
  final approval =
      (payload['approval'] as Map?)?.cast<String, dynamic>() ??
      const <String, dynamic>{};
  final summary = approval['summary']?.toString().trim() ?? '';
  final decision =
      payload['decision']?.toString().trim() ??
      approval['status']?.toString().trim() ??
      '';
  final decisionNote = approval['decisionNote']?.toString().trim() ?? '';
  final lines = <String>[];

  // 这里需要把“手动点了总是允许”和“后续自动放行”区分开，
  // 否则用户只能看到一条模糊的 approved，不知道规则是否真的生效。
  if (decisionNote == 'auto-approved-for-workspace') {
    lines.add(AppText.current('该授权已按当前项目规则自动放行。'));
  } else if (decisionNote == 'always-approved-for-workspace') {
    lines.add(AppText.current('该授权已处理，并已加入当前项目的自动允许规则。'));
  } else if (decision == 'approved') {
    lines.add(AppText.current('该授权已批准，本轮继续执行。'));
  } else if (decision == 'rejected') {
    lines.add(AppText.current('该授权已拒绝，本轮已停止继续执行。'));
  } else {
    lines.add(AppText.current('该授权状态已更新。'));
  }

  if (summary.isNotEmpty) {
    lines.add('${AppText.current('处理内容：')}$summary');
  }

  return ChatMessageModel(
    id: 'approval-resolved-${approval['id'] ?? event.timestamp}-${decisionNote.isEmpty ? decision : decisionNote}',
    type: 'system',
    text: lines.join('\n'),
    timestamp: event.timestamp,
    isComplete: true,
    eventType: event.type,
    details: buildEventDetails(
      event,
      jsonPayload: approval,
      leading: [
        if ((approval['resolvedAt']?.toString() ?? '').isNotEmpty)
          ChatMessageDetail(
            title: AppText.current('处理时间'),
            body: approval['resolvedAt'].toString(),
          ),
        if ((approval['command']?.toString() ?? '').isNotEmpty)
          ChatMessageDetail(
            title: AppText.current('命令'),
            body: approval['command'].toString(),
          ),
        if ((approval['cwd']?.toString() ?? '').isNotEmpty)
          ChatMessageDetail(
            title: AppText.current('工作目录'),
            body: approval['cwd'].toString(),
          ),
      ],
    ),
  );
}
