import 'dart:async';
import '../../../models/remote_session.dart';
import '../../../models/gateway_event.dart';
import '../../../models/schedule_draft.dart';
import '../../../services/sound_cue_service.dart';

List<ScheduleDraftModel> applyScheduleDraftEvent(
  List<ScheduleDraftModel> current,
  GatewayEvent event,
  String sessionId,
) {
  if (event.type == 'schedule-draft') {
    final draftJson = (event.payload?['draft'] as Map?)
        ?.cast<String, dynamic>();
    if (draftJson == null) {
      return current;
    }
    final draft = ScheduleDraftModel.fromJson(draftJson);
    if (!draft.canResolve || draft.sourceSessionId != sessionId) {
      return current;
    }
    return [
      draft,
      ...current.where((item) => item.id != draft.id),
    ].take(20).toList(growable: false);
  }
  if (event.type == 'schedule-draft-updated') {
    final draftId = event.payload?['draftId']?.toString().trim() ?? '';
    final status = event.payload?['status']?.toString().trim() ?? '';
    if (draftId.isNotEmpty && status == 'pending') {
      return current
          .map(
            (item) => item.id == draftId
                ? item.applyUpdate(event.payload ?? const {})
                : item,
          )
          .toList(growable: false);
    }
    if (draftId.isNotEmpty && status != 'pending') {
      return current
          .where((item) => item.id != draftId)
          .toList(growable: false);
    }
  }
  return current;
}

bool isTerminalStatus(String status) {
  return status == 'completed' || status == 'failed' || status == 'cancelled';
}

String? completeFinalAgentMessageTurnId(GatewayEvent event) {
  if (event.payload?['eventType'] != 'item/completed') {
    return null;
  }
  final jsonPayload = event.payload?['jsonPayload'];
  if (jsonPayload is! Map) {
    return null;
  }
  final item = jsonPayload['item'];
  if (item is! Map) {
    return null;
  }
  final type = item['type']?.toString();
  if ((type != 'agentMessage' && type != 'agent_message') ||
      !item.containsKey('text') ||
      item['phase'] == 'commentary') {
    return null;
  }
  final turnId = jsonPayload['turnId']?.toString().trim() ?? '';
  return turnId.isEmpty ? null : turnId;
}

void playTerminalCueForObservedTransition(
  SoundCueService sound, {
  required RemoteSessionModel previousSession,
  required RemoteSessionModel nextSession,
  String? timestamp,
}) {
  if (!isRunningLikeStatus(previousSession.status) ||
      !_isSoundCueTerminalStatus(nextSession.status)) {
    return;
  }

  final finishedAt =
      nextSession.lastTurnFinishedAt ??
      nextSession.finishedAt ??
      timestamp ??
      nextSession.lastUpdatedAt;

  // WebSocket 在 Cloudflare/Tunnel 场景下可能断流，页面会通过轮询看到“已完成”。
  // 这里补齐完成提示音链路，避免 UI 已结束但没有任何声音反馈。
  unawaited(
    sound.playForEvent(
      GatewayEvent(
        type: 'session-finished',
        sessionId: nextSession.id,
        timestamp: finishedAt,
        payload: {
          'sessionId': nextSession.id,
          'status': nextSession.status,
          'session': {
            'id': nextSession.id,
            'title': nextSession.title,
            'latestPrompt': nextSession.latestPrompt,
            'status': nextSession.status,
            'lastTurnFinishedAt': nextSession.lastTurnFinishedAt,
            'finishedAt': nextSession.finishedAt,
          },
        },
      ),
    ),
  );
}

bool isRunningLikeStatus(String status) {
  return status == 'starting' ||
      status == 'running' ||
      status == 'waiting-approval';
}

bool _isSoundCueTerminalStatus(String status) {
  return status == 'completed' || status == 'failed';
}
